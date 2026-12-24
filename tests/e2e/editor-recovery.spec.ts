/**
 * A refresh keeps the editor's state: the selected frame, the view, and edits that hadn't been
 * saved yet. Saves are held back by failing the PUT, the way a stopped server would.
 */
import type { Page, Route } from '@playwright/test';
import type { Frame } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { disconnected } from './fixtures/page.ts';
import { screen } from './fixtures/screen.ts';

const tagged = { tag: '@editor' };

const W = 6000;
const H = 4000;
const FRAMES: Frame[] = [
  { id: 'f01', rect: { x: 800, y: 600, w: 1280, h: 720 } },
  { id: 'f02', rect: { x: 3000, y: 2000, w: 1280, h: 720 } },
];

/**
 * Waits until the editor has opened the image (its view and selection are restored then).
 * Not until every tile has drawn: at large sizes on a slow machine, that takes most of a
 * test's time after each refresh, and nothing here looks at the pixels.
 */
async function ready(page: Page) {
  await page.waitForFunction(() => window.wallpaperTour?.editor?.viewer.world.getItemAt(0));
}

const editor = {
  frames: (page: Page) => page.evaluate(() => window.wallpaperTour!.editor!.session.tour.frames),
  selected: (page: Page) => page.evaluate(() => window.wallpaperTour!.editor!.frames.selected),
  view: (page: Page) =>
    page.evaluate(() => {
      const vp = window.wallpaperTour!.editor!.viewer.viewport;
      const c = vp.getCenter(false);
      return { x: c.x, y: c.y, zoom: vp.getZoom(false) };
    }),
};

async function onDisk(page: Page, origin: string, slug: string) {
  const res = await page.request.get(`${origin}/api/tours/${slug}`);
  return (await res.json()) as { version: string; tour: { name: string; frames: Frame[] } };
}

/** Makes every save fail until the returned function is called. */
async function holdSaves(page: Page) {
  const block = (route: Route) =>
    route.request().method() === 'PUT' ? route.abort() : route.fallback();
  await page.route('**/api/tours/*', block);
  return () => page.unroute('**/api/tours/*', block);
}

test('a refresh keeps the selected frame and the view', tagged, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
  await page.goto(`${app.origin}/#/tours/${slug}`);
  await ready(page);
  await page.keyboard.press(']');
  await page.keyboard.press(']');
  await page.evaluate(() => {
    const vp = window.wallpaperTour!.editor!.viewer.viewport;
    vp.zoomTo(vp.getZoom() * 3, undefined, true);
    const c = vp.getCenter(true);
    c.x += 0.05;
    c.y += 0.02;
    vp.panTo(c, true);
  });
  const before = await editor.view(page);
  // The view is written once it has rested.
  await expect
    .poll(async () => {
      const stored = await page.evaluate(
        (s) => localStorage.getItem(`wallpaper-tour:editor:${s}`),
        slug,
      );
      const zoom = (JSON.parse(stored ?? '{}') as { view?: { zoom: number } }).view?.zoom ?? 0;
      return Math.abs(zoom / before.zoom - 1) < 1e-6;
    })
    .toBe(true);

  await page.reload();
  await ready(page);
  expect(await editor.selected(page)).toBe('f02');
  await expect(page.locator('.frame-label')).toContainText('Frame 2');
  const after = await editor.view(page);
  expect(after.zoom).toBeCloseTo(before.zoom, 4);
  expect(after.x).toBeCloseTo(before.x, 4);
  expect(after.y).toBeCloseTo(before.y, 4);
});

test(
  'edits that could not be saved survive a refresh, then save',
  tagged,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}`);
    await ready(page);
    const release = await holdSaves(page);
    await page.evaluate(() => window.wallpaperTour!.editor!.frames.select('f01'));
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Delete');
    await expect(page.getByRole('status')).toHaveText(/couldn.t save|not saved/i);
    expect((await onDisk(page, app.origin, slug)).tour.frames).toHaveLength(2);

    // Saves still fail on the way out (the save on leaving the page), then work again.
    await page.reload();
    await release();
    await ready(page);
    expect((await editor.frames(page)).map((f) => f.id)).toEqual(['f02']);
    await expect(page.getByRole('status')).toHaveText('Saved');
    await expect
      .poll(async () => (await onDisk(page, app.origin, slug)).tour.frames.map((f) => f.id))
      .toEqual(['f02']);
    // Once saved, nothing is waiting: another refresh shows the same.
    await page.reload();
    await ready(page);
    expect((await editor.frames(page)).map((f) => f.id)).toEqual(['f02']);
  },
);

test(
  'if the file changed meanwhile, restored edits ask before overwriting it',
  tagged,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}`);
    await ready(page);
    const release = await holdSaves(page);
    await page.evaluate(() => window.wallpaperTour!.editor!.frames.select('f01'));
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('status')).toHaveText(/couldn.t save|not saved/i);

    // Another tab saves first. This tab's saves stay held until it has: let through any
    // earlier, the nudge could reach the file first, and there would be no edit left to drop.
    const disk = await onDisk(page, app.origin, slug);
    expect(disk.tour.frames).toEqual(FRAMES);
    const other = await page.request.put(`${app.origin}/api/tours/${slug}`, {
      data: { ...disk.tour, name: 'Saved by another tab' },
      headers: { 'if-match': `"${disk.version}"` },
    });
    expect(other.ok()).toBe(true);

    // The file has moved on, so the server refuses this tab's save on its way out, and the edit
    // is still waiting on reload. Released before the reload, not after, so the first save of
    // the reopened editor always reaches the server and is refused there.
    await release();
    await page.reload();
    await ready(page);
    const conflict = page.getByRole('alertdialog');
    await expect(conflict).toBeVisible();
    expect((await onDisk(page, app.origin, slug)).tour.name).toBe('Saved by another tab');

    await conflict.getByRole('button', { name: 'Load the saved one' }).click();
    await ready(page);
    await expect(page.getByRole('alertdialog')).toBeHidden();
    expect((await editor.frames(page))[0]!.rect.y).toBe(600);
    // The restored edit is gone for good, not offered again on the next refresh.
    await page.reload();
    await ready(page);
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await expect(page.getByRole('button', { name: /Saved by another tab/ })).toBeVisible();
  },
);

test('unreadable stored state is ignored', tagged, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
  await page.addInitScript(
    (s) => localStorage.setItem(`wallpaper-tour:editor:${s}`, '{"tour": 5, "view": "x'),
    slug,
  );
  await page.goto(`${app.origin}/#/tours/${slug}`);
  await ready(page);
  expect(await editor.frames(page)).toEqual(FRAMES);
  expect(await editor.selected(page)).toBeNull();
});

test.describe('the server stops while editing', () => {
  // Long enough that a big window drawn in software, a second a frame, isn't taken for it.
  test.use({ disconnectTimeoutMs: 4000 });

  test(
    'editing goes on while disconnected, and the last change saves by itself afterwards',
    tagged,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
      await page.goto(`${app.origin}/#/tours/${slug}`);
      await ready(page);
      await app.stop();
      // Nothing is being asked of the server here: the page notices by itself. Drawing the image
      // can hold a slow machine up for seconds first.
      await expect(disconnected(page)).toBeVisible({ timeout: 20_000 });
      await page.evaluate(() => window.wallpaperTour!.editor!.frames.select('f01'));
      await page.keyboard.press('ArrowDown');
      const status = page.locator('.save-status');
      await expect(status).toHaveText(/not saved/i);
      await screen(page, 'Editor, disconnected from the server');

      await app.start();
      await expect(disconnected(page)).toHaveCount(0, { timeout: 20_000 });
      // No further edit: the failed save is tried again on its own.
      await expect(status).toHaveText('Saved', { timeout: 20_000 });
      expect((await onDisk(page, app.origin, slug)).tour.frames[0]!.rect.y).toBe(601);
    },
  );
});
