/**
 * The selected frame's label and actions: what it says, where it sits, and what its actions and
 * the nudge and delete keys do. Placement is checked against the frame on screen, in pixels,
 * with a little tolerance.
 */
import type { Page } from '@playwright/test';
import type { Frame, Rect } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { screen } from './fixtures/screen.ts';

const editor = { tag: '@editor' };

const W = 6000;
const H = 4000;
const FRAMES: Frame[] = [
  { id: 'f01', rect: { x: 800, y: 600, w: 1280, h: 720 } },
  // 6000 source pixels wide for a 5120 output: no enlargement.
  { id: 'f02', rect: { x: 0, y: 625, w: 6000, h: 3375 }, label: 'Wide frame_2' },
];

async function open(page: Page, origin: string, slug: string) {
  await page.goto(`${origin}/#/tours/${slug}`);
  await page.waitForFunction(
    () => window.wallpaperTour?.editor?.viewer.world.getItemAt(0)?.getFullyLoaded() === true,
  );
}

const select = (page: Page, id: string | null) =>
  page.evaluate((i) => window.wallpaperTour!.editor!.frames.select(i), id);
const frames = (page: Page) =>
  page.evaluate(() => window.wallpaperTour!.editor!.session.tour.frames);

async function onScreen(page: Page, rect: Rect) {
  return page.evaluate((r) => {
    const viewer = window.wallpaperTour!.editor!.viewer;
    const box = viewer.element.getBoundingClientRect();
    const vp = viewer.viewport;
    const a = vp.viewportToViewerElementCoordinates(vp.imageToViewportCoordinates(r.x, r.y));
    const b = vp.viewportToViewerElementCoordinates(
      vp.imageToViewportCoordinates(r.x + r.w, r.y + r.h),
    );
    return {
      left: box.left + a.x,
      top: box.top + a.y,
      right: box.left + b.x,
      bottom: box.top + b.y,
    };
  }, rect);
}

test(
  'the label shows the frame and sits on its edges, inside the window',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);
    const label = page.locator('.frame-label');
    const actions = page.getByRole('toolbar', { name: 'Frame 1 actions' });
    await expect(label).toBeHidden();

    await select(page, 'f01');
    await expect(label).toBeVisible();
    await expect(label).toContainText('Frame 1');
    await expect(label).toContainText('x 800, y 600');
    await expect(label).toContainText('1280 × 720 px');
    // 1280 source pixels for a 5120-wide output: enlarged, so a warning.
    const scale = label.locator('.frame-label-scale');
    await expect(scale).toHaveText('Scale 0.25');
    await expect(scale).toHaveClass(/warn/);
    await expect(scale).toHaveAttribute('title', /enlarged/);
    await screen(page, 'Editor, frame label with an enlarged-scale warning');

    const frame = await onScreen(page, FRAMES[0]!.rect);
    const l = (await label.boundingBox())!;
    const a = (await actions.boundingBox())!;
    expect(Math.abs(l.x - frame.left)).toBeLessThanOrEqual(2);
    expect(l.y).toBeGreaterThanOrEqual(frame.bottom);
    expect(l.y).toBeLessThanOrEqual(frame.bottom + 12);
    expect(Math.abs(a.x + a.width - frame.right)).toBeLessThanOrEqual(2);
    expect(a.y + a.height).toBeLessThanOrEqual(frame.top);

    // A named frame, as wide as the image: no warning, and the label stays inside the window.
    await select(page, 'f02');
    await expect(label).toContainText('Wide frame_2');
    await expect(label.locator('.frame-label-scale')).toHaveText('Scale 1.17');
    await expect(label.locator('.frame-label-scale')).not.toHaveClass(/warn/);
    const viewport = page.viewportSize()!;
    for (const box of [
      await label.boundingBox(),
      await page.locator('.frame-actions').boundingBox(),
    ]) {
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    }

    await page.keyboard.press('Escape');
    await expect(label).toBeHidden();
  },
);

test(
  'arrow keys nudge by 1 source pixel, Shift by 10; Delete removes the frame',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);
    await select(page, 'f01');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowLeft');
    expect((await frames(page))[0]!.rect).toEqual({ x: 791, y: 601, w: 1280, h: 720 });
    await expect(page.locator('.frame-label')).toContainText('x 791, y 601');

    await page.keyboard.press('Delete');
    expect((await frames(page)).map((f) => f.id)).toEqual(['f02']);
    await expect(page.locator('.frame-label')).toBeHidden();
    await expect
      .poll(async () => {
        const res = await page.request.get(`${app.origin}/api/tours/${slug}`);
        return ((await res.json()) as { tour: { frames: Frame[] } }).tour.frames.length;
      })
      .toBe(1);
  },
);

test('the actions zoom to fit, rename and delete the frame', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
  await open(page, app.origin, slug);
  await select(page, 'f01');
  const actions = page.getByRole('toolbar', { name: 'Frame 1 actions' });

  // Zoom to fit: the frame fills about 80% of the window in its tighter direction, centred.
  await actions.getByRole('button', { name: 'Zoom to fit' }).click();
  // Until the zoom animation has finished.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const vp = window.wallpaperTour!.editor!.viewer.viewport;
        return Math.abs(vp.getZoom(true) / vp.getZoom(false) - 1) < 1e-4;
      }),
    )
    .toBe(true);
  const frame = await onScreen(page, FRAMES[0]!.rect);
  const stage = (await page.locator('.editor-stage').boundingBox())!;
  const fill = Math.max(
    (frame.right - frame.left) / stage.width,
    (frame.bottom - frame.top) / stage.height,
  );
  expect(fill).toBeGreaterThan(0.75);
  expect(fill).toBeLessThan(0.85);
  expect(Math.abs((frame.left + frame.right) / 2 - (stage.x + stage.width / 2))).toBeLessThan(4);
  expect(Math.abs((frame.top + frame.bottom) / 2 - (stage.y + stage.height / 2))).toBeLessThan(4);

  // The frame now fills the window, so its actions would sit under an island: they step clear.
  const overlapping = await page.evaluate(() => {
    const boxes = (sel: string) =>
      [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect());
    const mine = boxes('.frame-actions, .frame-label');
    return boxes('.island').filter((o) =>
      mine.some(
        (m) => m.left < o.right && o.left < m.right && m.top < o.bottom && o.top < m.bottom,
      ),
    ).length;
  });
  expect(overlapping).toBe(0);

  // Rename, then clear the name to go back to the number.
  await actions.getByRole('button', { name: 'Rename' }).click();
  const input = page.getByRole('textbox', { name: 'Frame name' });
  await expect(input).toBeFocused();
  await input.fill('frame_1 close-up');
  await screen(page, 'Editor, renaming a frame');
  // Shortcuts don't fire while typing: "f" stays in the field.
  await expect(page.getByRole('button', { name: 'Add frame' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await input.press('Enter');
  expect((await frames(page))[0]!.label).toBe('frame_1 close-up');
  await expect(page.locator('.frame-label')).toContainText('frame_1 close-up');

  await page
    .getByRole('toolbar', { name: 'frame_1 close-up actions' })
    .getByRole('button', { name: 'Rename' })
    .click();
  await input.fill('');
  await input.press('Enter');
  expect((await frames(page))[0]).not.toHaveProperty('label');
  await expect(page.locator('.frame-label')).toContainText('Frame 1');

  // Esc while renaming keeps the old name and leaves the frame selected.
  await actions.getByRole('button', { name: 'Rename' }).click();
  await input.fill('not kept');
  await input.press('Escape');
  expect((await frames(page))[0]).not.toHaveProperty('label');
  expect(await page.evaluate(() => window.wallpaperTour!.editor!.frames.selected)).toBe('f01');

  await actions.getByRole('button', { name: 'Delete frame' }).click();
  expect((await frames(page)).map((f) => f.id)).toEqual(['f02']);
});
