/**
 * The filmstrip: thumbnails in tour order that show their frame's part of the image, click to
 * select and fit, drag or Alt+arrow to reorder, and a strip that stays inside the window with
 * many frames. Thumbnail pixels are compared with the gradient's expected colours with a
 * tolerance, never exactly.
 */
import type { Page } from '@playwright/test';
import { closeTo, expectedColour } from '../helpers/source-image.ts';
import type { Frame } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { screen } from './fixtures/screen.ts';

const editor = { tag: '@editor' };

const W = 6000;
const H = 4000;
const FRAMES: Frame[] = [
  { id: 'f01', rect: { x: 300, y: 300, w: 1280, h: 720 } },
  { id: 'f02', rect: { x: 2400, y: 1600, w: 1280, h: 720 } },
  { id: 'f03', rect: { x: 4300, y: 2900, w: 1280, h: 720 } },
];

async function open(page: Page, origin: string, slug: string) {
  await page.goto(`${origin}/#/tours/${slug}`);
  await page.waitForFunction(
    () => window.wallpaperTour?.editor?.viewer.world.getItemAt(0)?.getFullyLoaded() === true,
  );
}

const ids = (page: Page) =>
  page.evaluate(() => window.wallpaperTour!.editor!.session.tour.frames.map((f) => f.id));
const thumbs = (page: Page) => page.locator('.filmstrip .thumb');

async function savedIds(page: Page, origin: string, slug: string) {
  const res = await page.request.get(`${origin}/api/tours/${slug}`);
  return ((await res.json()) as { tour: { frames: Frame[] } }).tour.frames.map((f) => f.id);
}

test(
  'thumbnails show each frame, in tour order, numbered and in its colour',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);
    await expect(thumbs(page)).toHaveCount(3);
    await expect(thumbs(page).locator('.thumb-number')).toHaveText(['1', '2', '3']);
    await expect(thumbs(page).nth(1)).toHaveAccessibleName('Frame 2');

    // The thumbnail's border is the colour of the frame's outline on the image.
    const colours = await page.evaluate(() =>
      ['f01', 'f02', 'f03'].map((id) => ({
        thumb: getComputedStyle(document.querySelector(`.thumb[data-id="${id}"]`)!).borderTopColor,
        outline: getComputedStyle(
          document.querySelector(`.editor-stage .frame[data-id="${id}"] .frame-box`)!,
        ).stroke,
      })),
    );
    for (const { thumb, outline } of colours) expect(thumb).toBe(outline);
    expect(new Set(colours.map((c) => c.thumb)).size).toBe(3);

    // Each thumbnail shows its frame: sample points away from the number badge.
    for (const [i, frame] of FRAMES.entries()) {
      const canvas = thumbs(page).nth(i).locator('canvas');
      await expect(canvas).toHaveAttribute('data-drawn', /.+/);
      const samples = await canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext('2d')!;
        return [0.5, 0.75].flatMap((fy) =>
          [0.5, 0.8].map((fx) => {
            const [r, g, b] = ctx.getImageData(
              Math.floor(el.width * fx),
              Math.floor(el.height * fy),
              1,
              1,
            ).data;
            return { fx, fy, rgb: [r!, g!, b!] };
          }),
        );
      });
      for (const { fx, fy, rgb } of samples) {
        const expected = expectedColour(
          frame.rect.x + frame.rect.w * fx,
          frame.rect.y + frame.rect.h * fy,
          W,
          H,
        );
        expect(
          closeTo(rgb, expected, 12),
          `${frame.id} at ${fx},${fy}: ${rgb} vs ${expected}`,
        ).toBe(true);
      }
    }
    await screen(page, 'Editor, filmstrip with three frames');
  },
);

test('a click selects the frame and fits it in the window', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
  await open(page, app.origin, slug);
  await thumbs(page).nth(1).click();
  expect(await page.evaluate(() => window.wallpaperTour!.editor!.frames.selected)).toBe('f02');
  await expect(thumbs(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(thumbs(page).nth(0)).toHaveAttribute('aria-current', 'false');

  await expect
    .poll(() =>
      page.evaluate(() => {
        const vp = window.wallpaperTour!.editor!.viewer.viewport;
        return Math.abs(vp.getZoom(true) / vp.getZoom(false) - 1) < 1e-4;
      }),
    )
    .toBe(true);
  const fill = await page.evaluate((r) => {
    const viewer = window.wallpaperTour!.editor!.viewer;
    const vp = viewer.viewport;
    const a = vp.viewportToViewerElementCoordinates(vp.imageToViewportCoordinates(r.x, r.y));
    const b = vp.viewportToViewerElementCoordinates(
      vp.imageToViewportCoordinates(r.x + r.w, r.y + r.h),
    );
    const el = viewer.element;
    return Math.max((b.x - a.x) / el.clientWidth, (b.y - a.y) / el.clientHeight);
  }, FRAMES[1]!.rect);
  expect(fill).toBeGreaterThan(0.75);
  expect(fill).toBeLessThan(0.85);
});

test(
  'dragging a thumbnail, or Alt with an arrow key, reorders the tour',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);

    // Frame 1 dropped on the right half of frame 3 goes after it.
    const third = (await thumbs(page).nth(2).boundingBox())!;
    await thumbs(page)
      .nth(0)
      .dragTo(thumbs(page).nth(2), { targetPosition: { x: third.width - 4, y: third.height / 2 } });
    expect(await ids(page)).toEqual(['f02', 'f03', 'f01']);
    await expect(thumbs(page).locator('.thumb-number')).toHaveText(['1', '2', '3']);
    await expect(thumbs(page).nth(2)).toHaveAttribute('data-id', 'f01');
    // The outlines on the image renumber too.
    await expect(page.locator('.editor-stage .frame[data-id="f01"] .frame-number')).toHaveText('3');

    // Dropped on the left half of the first thumbnail, it goes before it.
    const first = (await thumbs(page).nth(0).boundingBox())!;
    await thumbs(page)
      .nth(1)
      .dragTo(thumbs(page).nth(0), { targetPosition: { x: 4, y: first.height / 2 } });
    expect(await ids(page)).toEqual(['f03', 'f02', 'f01']);

    await page.locator('.thumb[data-id="f01"]').focus();
    await page.keyboard.press('Alt+ArrowLeft');
    expect(await ids(page)).toEqual(['f03', 'f01', 'f02']);
    await expect(page.locator('.thumb[data-id="f01"]')).toBeFocused();
    await expect.poll(() => savedIds(page, app.origin, slug)).toEqual(['f03', 'f01', 'f02']);
  },
);

test(
  'new frames join the end, deleted ones leave, and an empty tour says so',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: [FRAMES[0]!] });
    await open(page, app.origin, slug);
    const empty = page.getByText('Frames you add appear here, in tour order.');
    await expect(empty).toBeHidden();

    await page.keyboard.press('f');
    const box = (await page.locator('.editor-stage').boundingBox())!;
    const from = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.45 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 70, { steps: 6 });
    await page.mouse.up();
    await expect(thumbs(page)).toHaveCount(2);
    await expect(thumbs(page).nth(1)).toHaveAttribute('data-id', 'f02');
    await expect(thumbs(page).nth(1)).toHaveAttribute('aria-current', 'true');

    await page.keyboard.press('Delete');
    await page.keyboard.press('[');
    await page.keyboard.press('Delete');
    await expect(thumbs(page)).toHaveCount(0);
    await expect(empty).toBeVisible();
  },
);

test(
  'with many frames the strip stays in the window and scrolls to the selected one',
  editor,
  async ({ page, app }) => {
    const many: Frame[] = Array.from({ length: 24 }, (_, i) => ({
      id: `f${String(i + 1).padStart(2, '0')}`,
      rect: { x: 200 + (i % 6) * 900, y: 300 + Math.floor(i / 6) * 900, w: 768, h: 432 },
    }));
    const slug = await app.tourOn('frame_1', W, H, { frames: many });
    await open(page, app.origin, slug);
    const strip = (await page.locator('.filmstrip').boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(strip.x).toBeGreaterThanOrEqual(0);
    expect(strip.x + strip.width).toBeLessThanOrEqual(viewport.width);
    await expect(page.getByRole('link', { name: 'Review frames →' })).toBeInViewport();

    // The last frame, selected with [ from none, is scrolled into view in the strip.
    await page.keyboard.press('[');
    const list = (await page.locator('.filmstrip-frames').boundingBox())!;
    const last = (await thumbs(page).last().boundingBox())!;
    expect(last.x).toBeGreaterThanOrEqual(list.x - 1);
    expect(last.x + last.width).toBeLessThanOrEqual(list.x + list.width + 1);
    await screen(page, 'Editor, filmstrip with 24 frames, the last selected');
  },
);
