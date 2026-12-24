/**
 * Frames in the editor: drawing with Add Frame, selecting, the outlines, and edge panning.
 * Positions are compared in screen pixels with a few pixels' tolerance, since frames snap to
 * whole source pixels and the output's aspect ratio.
 */
import type { Page } from '@playwright/test';
import { heightForWidth } from '../../src/shared/tour/rules.ts';
import type { Frame, Rect } from '../../src/shared/tour/types.ts';
import { expect, test, type AppFixture } from './fixtures/app.ts';
import { screen, screenFlow } from './fixtures/screen.ts';

const editor = { tag: '@editor' };

/**
 * The viewer uses half-size tiles when they are sharp enough for the window. At 1280 × 800 and
 * 2×, that takes an image more than 3200 pixels tall. A smaller one loads its full-size tiles,
 * more than twice as many, about one per animation frame: where frames are drawn slowly, in
 * software, opening the editor then takes nearly all of a test's time.
 */
const W = 4400;
const H = 3300;
const NEAR = 3;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function open(page: Page, slug: string, origin: string): Promise<Box> {
  await page.goto(`${origin}/#/tours/${slug}`);
  await page.waitForFunction(
    () => window.wallpaperTour?.editor?.viewer.world.getItemAt(0)?.getFullyLoaded() === true,
  );
  return (await page.locator('.editor-stage').boundingBox())!;
}

const frames = (page: Page) =>
  page.evaluate(() => window.wallpaperTour!.editor!.session.tour.frames);
const selected = (page: Page) => page.evaluate(() => window.wallpaperTour!.editor!.frames.selected);
const centre = (page: Page) =>
  page.evaluate(() => {
    const c = window.wallpaperTour!.editor!.viewer.viewport.getCenter(true);
    return { x: c.x, y: c.y };
  });

/** A rect in source pixels, as it sits on the page. */
async function onScreen(page: Page, rect: Rect): Promise<Box> {
  return page.evaluate((r) => {
    const viewer = window.wallpaperTour!.editor!.viewer;
    const box = viewer.element.getBoundingClientRect();
    const vp = viewer.viewport;
    const a = vp.viewportToViewerElementCoordinates(vp.imageToViewportCoordinates(r.x, r.y));
    const b = vp.viewportToViewerElementCoordinates(
      vp.imageToViewportCoordinates(r.x + r.w, r.y + r.h),
    );
    return { x: box.left + a.x, y: box.top + a.y, width: b.x - a.x, height: b.y - a.y };
  }, rect);
}

/** Waits until the view has stopped moving: no zoom or pan animation left. */
async function settled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const vp = window.wallpaperTour!.editor!.viewer.viewport;
        const [c, t] = [vp.getCenter(true), vp.getCenter(false)];
        return (
          Math.abs(vp.getZoom(true) / vp.getZoom(false) - 1) < 1e-6 &&
          Math.hypot(c.x - t.x, c.y - t.y) < 1e-6
        );
      }),
    )
    .toBe(true);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

function expectOutputAspect(rect: Rect) {
  expect(
    Math.abs(rect.h - heightForWidth(rect.w, { width: 5120, height: 2880 })),
  ).toBeLessThanOrEqual(1);
}

test(
  'Add Frame draws a frame at the output aspect ratio, numbered, selected and saved',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H);
    const box = await open(page, slug, app.origin);
    const addButton = page.getByRole('button', { name: 'Add frame' });
    await expect(addButton).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('f');
    await expect(addButton).toHaveAttribute('aria-pressed', 'true');

    // A drag much taller than the output's shape: the frame grows to cover the pointer.
    const from = { x: box.x + box.width * 0.35, y: box.y + box.height * 0.3 };
    const to = { x: from.x + 120, y: from.y + 160 };
    const flow = screenFlow(page, 'Editor, drawing a frame');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await flow.step('While dragging');
    await page.mouse.up();

    const [frame] = await frames(page);
    expect(frame).toBeDefined();
    expect(frame!.id).toBe('f01');
    expectOutputAspect(frame!.rect);
    const drawn = await onScreen(page, frame!.rect);
    expect(Math.abs(drawn.x - from.x)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(drawn.y - from.y)).toBeLessThanOrEqual(NEAR);
    expect(drawn.x + drawn.width).toBeGreaterThanOrEqual(to.x - NEAR);
    expect(drawn.y + drawn.height).toBeGreaterThanOrEqual(to.y - NEAR);

    expect(await selected(page)).toBe('f01');
    const outline = page.locator('.editor-stage .frame[data-id="f01"]');
    await expect(outline).toHaveClass(/selected/);
    await expect(outline.locator('.frame-number')).toHaveText('1');
    await expect(page.locator('.minimap .frame[data-id="f01"]')).toHaveCount(1);
    await flow.step('Drawn, numbered and selected');

    await expect
      .poll(async () => {
        const saved = await page.request.get(`${app.origin}/api/tours/${slug}`);
        return ((await saved.json()) as { tour: { frames: Frame[] } }).tour.frames;
      })
      .toEqual([frame]);
  },
);

test(
  'Pan drags move the view and add nothing; Shift draws from the centre',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H);
    const box = await open(page, slug, app.origin);
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    const before = await centre(page);
    await drag(page, mid, { x: mid.x - 150, y: mid.y - 80 });
    await expect.poll(async () => (await centre(page)).x).not.toBeCloseTo(before.x, 3);
    expect(await frames(page)).toEqual([]);
    // The pan glides on after the drag; draw once the view is still, or it moves under the frame.
    await settled(page);

    await page.getByRole('button', { name: 'Add frame' }).click();
    await page.keyboard.down('Shift');
    await drag(page, mid, { x: mid.x + 100, y: mid.y + 40 });
    await page.keyboard.up('Shift');
    const [frame] = await frames(page);
    expectOutputAspect(frame!.rect);
    const drawn = await onScreen(page, frame!.rect);
    expect(Math.abs(drawn.x + drawn.width / 2 - mid.x)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(drawn.y + drawn.height / 2 - mid.y)).toBeLessThanOrEqual(NEAR);
    expect(drawn.width).toBeGreaterThanOrEqual(200 - NEAR);
  },
);

test(
  'a click selects a frame; hover shows a pointer but not mid-drag; keys move and clear the selection',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, {
      frames: [
        { id: 'f01', rect: { x: 400, y: 400, w: 1280, h: 720 } },
        { id: 'f02', rect: { x: 2200, y: 1600, w: 1280, h: 720 } },
      ],
    });
    const box = await open(page, slug, app.origin);
    const first = await onScreen(page, { x: 400, y: 400, w: 1280, h: 720 });
    const inFirst = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
    const stage = page.locator('.editor-stage');

    // Each frame has its own palette colour.
    const strokes = await page
      .locator('.editor-stage .frame-box')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).stroke));
    expect(strokes).toHaveLength(2);
    expect(strokes[0]).not.toBe(strokes[1]);

    await page.mouse.move(inFirst.x, inFirst.y);
    await expect(stage).toHaveClass(/over-frame/);
    await page.mouse.move(box.x + 30, box.y + box.height / 2 - 120);
    await expect(stage).not.toHaveClass(/over-frame/);

    await page.mouse.click(inFirst.x, inFirst.y);
    expect(await selected(page)).toBe('f01');
    await screen(page, 'Editor, two frames, the first selected');
    await page.keyboard.press(']');
    expect(await selected(page)).toBe('f02');
    await page.keyboard.press('Escape');
    expect(await selected(page)).toBeNull();

    // Away from the first click, or the two make a double-click, which zooms in.
    await page.mouse.click(inFirst.x + 40, inFirst.y);
    expect(await selected(page)).toBe('f01');
    // Clear of both frames and every island.
    await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.75);
    expect(await selected(page)).toBeNull();

    // Mid-drag, crossing a frame doesn't count as hovering it.
    await page.keyboard.press('f');
    await page.mouse.move(first.x - 40, first.y - 40);
    await page.mouse.down();
    await page.mouse.move(inFirst.x, inFirst.y, { steps: 6 });
    await expect(stage).not.toHaveClass(/over-frame/);
    await page.mouse.up();
    expect(await frames(page)).toHaveLength(3);

    // Shortcuts don't fire while typing in a field.
    await page.locator('.tour-name-button').click();
    await page.keyboard.press('v');
    await expect(page.getByRole('button', { name: 'Add frame' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  },
);

test(
  'edge panning scrolls the view while a frame is drawn near an edge, unless it is off',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H);
    const box = await open(page, slug, app.origin);
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const edge = { x: box.x + box.width - 2, y: mid.y };
    const edgeButton = page.getByRole('button', { name: 'Edge panning' });
    await expect(edgeButton).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('f');

    const before = await centre(page);
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down();
    await page.mouse.move(edge.x, edge.y, { steps: 8 });
    await expect.poll(async () => (await centre(page)).x).toBeGreaterThan(before.x);
    await page.mouse.up();
    const [frame] = await frames(page);
    const drawn = await onScreen(page, frame!.rect);
    // The view moved under the pointer, so the frame now starts left of where the press was.
    expect(drawn.x).toBeLessThan(mid.x - NEAR);

    await edgeButton.click();
    await expect(edgeButton).toHaveAttribute('aria-pressed', 'false');
    // Deselect, or the next press would grab the new frame rather than draw another.
    await page.keyboard.press('Escape');
    const still = await centre(page);
    await page.mouse.move(mid.x, mid.y + 60);
    await page.mouse.down();
    await page.mouse.move(edge.x, edge.y + 60, { steps: 8 });
    // Give a running scroll every chance to show before checking nothing moved.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.waitForTimeout(200);
    expect((await centre(page)).x).toBeCloseTo(still.x, 6);
    await page.mouse.up();
    expect(await frames(page)).toHaveLength(2);
  },
);

const SEEDED: Frame[] = [
  { id: 'f01', rect: { x: 800, y: 600, w: 1280, h: 720 } },
  { id: 'f02', rect: { x: 2400, y: 1800, w: 1280, h: 720 } },
];

/** Opens a tour with two frames and selects the first; returns where it sits on the page. */
async function withSelected(page: Page, app: AppFixture) {
  const slug = await app.tourOn('frame_1', W, H, { frames: SEEDED });
  const box = await open(page, slug, app.origin);
  await page.evaluate(() => window.wallpaperTour!.editor!.frames.select('f01'));
  return { slug, box, first: await onScreen(page, SEEDED[0]!.rect) };
}

test(
  'dragging the selected frame moves it, with either tool, and saves once',
  editor,
  async ({ page, app }) => {
    const { slug, first } = await withSelected(page, app);
    const scale = first.width / SEEDED[0]!.rect.w;
    const inside = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
    const puts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PUT') puts.push(r.url());
    });

    await page.mouse.move(inside.x, inside.y);
    await expect(page.locator('.editor-stage')).toHaveClass(/over-selected/);
    const before = await centre(page);
    await drag(page, inside, { x: inside.x + 60, y: inside.y + 30 });
    // The view didn't pan; the frame moved by the drag, in source pixels, and kept its size.
    expect((await centre(page)).x).toBeCloseTo(before.x, 6);
    let [moved] = await frames(page);
    expect(Math.abs(moved!.rect.x - (800 + 60 / scale))).toBeLessThanOrEqual(NEAR / scale);
    expect(Math.abs(moved!.rect.y - (600 + 30 / scale))).toBeLessThanOrEqual(NEAR / scale);
    expect([moved!.rect.w, moved!.rect.h]).toEqual([1280, 720]);
    await expect.poll(() => puts.length).toBe(1);

    // Add Frame on: a press on the selected frame still moves it, and draws nothing.
    await page.keyboard.press('f');
    const now = await onScreen(page, moved!.rect);
    await drag(page, { x: now.x + 20, y: now.y + 20 }, { x: now.x - 20, y: now.y + 20 });
    const all = await frames(page);
    expect(all).toHaveLength(2);
    [moved] = all;
    expect(moved!.rect.x).toBeLessThan(800 + 60 / scale - NEAR / scale);

    // Dragged far past the image, it stops at the edge. The drag ends in the window's corner,
    // past the image's top left: browsers don't all report a test's moves outside the page.
    const last = await onScreen(page, moved!.rect);
    await drag(page, { x: last.x + 20, y: last.y + 20 }, { x: 1, y: 1 });
    [moved] = await frames(page);
    expect([moved!.rect.x, moved!.rect.y]).toEqual([0, 0]);

    const saved = await page.request.get(`${app.origin}/api/tours/${slug}`);
    await expect
      .poll(async () => ((await saved.json()) as { tour: { frames: Frame[] } }).tour.frames.length)
      .toBe(2);
  },
);

test(
  'dragging a corner resizes the selected frame, the opposite corner or (Shift) the centre fixed',
  editor,
  async ({ page, app }) => {
    const { first } = await withSelected(page, app);
    await expect(page.locator('.editor-stage .frame.selected .frame-handle')).toHaveCount(4);
    const bottomRight = { x: first.x + first.width, y: first.y + first.height };

    await page.mouse.move(bottomRight.x, bottomRight.y);
    await expect(page.locator('.editor-stage')).toHaveClass(/over-corner-nwse/);
    await screen(page, 'Editor, a selected frame with corner handles');
    await drag(page, bottomRight, { x: bottomRight.x + 80, y: bottomRight.y + 10 });
    let [frame] = await frames(page);
    expectOutputAspect(frame!.rect);
    expect(frame!.rect.w).toBeGreaterThan(1280);
    // The top left corner stayed where it was.
    expect(Math.abs(frame!.rect.x - 800)).toBeLessThanOrEqual(1);
    expect(Math.abs(frame!.rect.y - 600)).toBeLessThanOrEqual(1);

    // Shift: the centre stays put and the frame shrinks from the top left corner.
    const now = await onScreen(page, frame!.rect);
    const c = { x: frame!.rect.x + frame!.rect.w / 2, y: frame!.rect.y + frame!.rect.h / 2 };
    await page.keyboard.down('Shift');
    await drag(page, { x: now.x, y: now.y }, { x: now.x + 40, y: now.y + 30 });
    await page.keyboard.up('Shift');
    [frame] = await frames(page);
    expectOutputAspect(frame!.rect);
    expect(frame!.rect.w).toBeLessThan(1280 + 80);
    expect(Math.abs(frame!.rect.x + frame!.rect.w / 2 - c.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(frame!.rect.y + frame!.rect.h / 2 - c.y)).toBeLessThanOrEqual(1);

    // Esc mid-drag leaves the frame as it was.
    const kept = frame!.rect;
    const at = await onScreen(page, kept);
    await page.mouse.move(at.x + at.width, at.y + at.height);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width + 100, at.y + at.height + 50, { steps: 5 });
    await screen(page, 'Editor, resizing a frame from a corner');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect((await frames(page))[0]!.rect).toEqual(kept);
  },
);

test(
  'a Pan drag starting on a frame that is not selected pans the view',
  editor,
  async ({ page, app }) => {
    const { box } = await withSelected(page, app);
    const second = await onScreen(page, SEEDED[1]!.rect);
    const inside = { x: second.x + 20, y: second.y + 20 };
    const before = await centre(page);
    await drag(page, inside, { x: inside.x - 100, y: inside.y - 50 });
    await expect.poll(async () => (await centre(page)).x).not.toBeCloseTo(before.x, 3);
    expect((await frames(page)).map((f) => f.rect)).toEqual(SEEDED.map((f) => f.rect));
    expect(box.width).toBeGreaterThan(0);
  },
);

test(
  'the editor owns the keys: F and R never flip or rotate the image, arrows nudge a selected frame or pan, = - 0 zoom',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, {
      frames: [{ id: 'f01', rect: { x: 800, y: 600, w: 1280, h: 720 } }],
    });
    const box = await open(page, slug, app.origin);
    // Focus the image as a user would: a click on it, clear of the frame.
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
    await expect(
      page.locator('.editor-stage > .openseadragon-container > .openseadragon-canvas'),
    ).toBeFocused();
    const view = () =>
      page.evaluate(() => {
        const vp = window.wallpaperTour!.editor!.viewer.viewport;
        return { flipped: vp.getFlip(), rotation: vp.getRotation() };
      });

    await page.keyboard.press('f');
    await page.keyboard.press('r');
    await page.keyboard.press('Shift+R');
    expect(await view()).toEqual({ flipped: false, rotation: 0 });
    await expect(page.getByRole('button', { name: 'Add frame' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // A frame selected: the arrow nudges it, and the view stays where it was.
    await page.keyboard.press('v');
    await page.evaluate(() => window.wallpaperTour!.editor!.frames.select('f01'));
    await settled(page);
    const before = await centre(page);
    // Held down, as a user holding the key would: OpenSeadragon pans for as long as it's down.
    await page.keyboard.down('ArrowRight');
    await expect.poll(async () => (await frames(page))[0]!.rect.x).toBe(801);
    await page.waitForTimeout(300);
    await page.keyboard.up('ArrowRight');
    await settled(page);
    expect(await centre(page)).toEqual(before);

    // Nothing selected: the editor's own keys pan and zoom the view; the frame stays put.
    await page.keyboard.press('Escape');
    const zoom = () =>
      page.evaluate(() => window.wallpaperTour!.editor!.viewer.viewport.getZoom(false));
    const home = await zoom();
    const target = () =>
      page.evaluate(() => window.wallpaperTour!.editor!.viewer.viewport.getCenter(false).x);
    const x0 = await target();
    await page.keyboard.press('ArrowRight');
    const step = (await target()) - x0;
    expect(step).toBeGreaterThan(0);
    await page.keyboard.press('Shift+ArrowLeft');
    expect(x0 + step - (await target())).toBeGreaterThan(step * 2);

    await page.keyboard.press('=');
    expect(await zoom()).toBeGreaterThan(home);
    const zoomedIn = await zoom();
    await page.keyboard.press('-');
    expect(await zoom()).toBeLessThan(zoomedIn);
    await page.keyboard.press('=');
    await page.keyboard.press('=');
    await page.keyboard.press('0');
    expect(await zoom()).toBeCloseTo(home, 6);
    expect((await frames(page))[0]!.rect.x).toBe(801);
  },
);
