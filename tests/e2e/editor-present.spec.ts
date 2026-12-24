/**
 * Present: the tour as a slideshow over the whole window, crossfading from frame to frame in
 * tour order, drawn from the tile cache. Pixels are compared with the gradient's expected
 * colours with a tolerance, never exactly.
 */
import type { Page } from '@playwright/test';
import { closeTo, expectedColour } from '../helpers/source-image.ts';
import type { Frame } from '../../src/shared/tour/types.ts';
import { FADE_MS, HOLD_MS } from '../../src/web/editor/present.ts';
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

const slideshow = (page: Page) => page.getByRole('dialog', { name: /presented$/ });
const caption = (page: Page) => page.locator('.present-caption');
const shownFrame = (page: Page) => page.locator('.present-frame.shown');

/**
 * The colour at the middle of the frame on show, against the gradient at the frame's centre.
 * The canvas is found by the frame it holds: while the slideshow plays, "the one on show" can
 * be the next frame by the time its pixels are read.
 */
async function showsFrame(page: Page, frame: Frame) {
  const canvas = page.locator(`.present-frame.shown[data-id="${frame.id}"]`);
  const rgb = await canvas.evaluate((el: HTMLCanvasElement) => {
    const [r, g, b] = el.getContext('2d')!.getImageData(el.width / 2, el.height / 2, 1, 1).data;
    return [r!, g!, b!];
  });
  const expected = expectedColour(
    frame.rect.x + frame.rect.w / 2,
    frame.rect.y + frame.rect.h / 2,
    W,
    H,
  );
  expect(closeTo(rgb, expected, 12), `${frame.id}: ${rgb} vs ${expected}`).toBe(true);
}

test(
  'Present shows each frame over the whole window from the selected one; arrows step, Esc closes',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);
    await page.locator('.filmstrip .thumb').nth(1).click();
    await page.getByRole('button', { name: 'Present' }).click();

    await expect(slideshow(page)).toBeVisible();
    // Paused, so on a slow machine it can't move on by itself between a step and its checks.
    await page.keyboard.press(' ');
    await expect(page.getByRole('button', { name: 'Play' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(caption(page)).toHaveText('Frame 2 of 3 · 08:00');
    await showsFrame(page, FRAMES[1]!);
    // As large as the window allows, at the output's aspect ratio.
    const box = (await shownFrame(page).boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(Math.max(box.width / viewport.width, box.height / viewport.height)).toBeCloseTo(1, 1);
    expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
    await screen(page, 'Editor, presenting frame 2 of 3');

    await page.keyboard.press('ArrowRight');
    await expect(caption(page)).toHaveText('Frame 3 of 3 · 16:00');
    await showsFrame(page, FRAMES[2]!);
    // It goes round: after the last frame comes the first.
    await page.keyboard.press('ArrowRight');
    await expect(caption(page)).toHaveText('Frame 1 of 3 · 00:00');
    await page.keyboard.press('ArrowLeft');
    await expect(caption(page)).toHaveText('Frame 3 of 3 · 16:00');

    // The editor's keys are off while presenting: Delete leaves the selected frame alone.
    await page.keyboard.press('Delete');
    expect(
      await page.evaluate(() => window.wallpaperTour!.editor!.session.tour.frames.length),
    ).toBe(3);

    await page.keyboard.press('Escape');
    await expect(slideshow(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Present' })).toBeFocused();
  },
);

test(
  'Present plays on by itself, fading each frame into the next',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: FRAMES });
    await open(page, app.origin, slug);
    await page.getByRole('button', { name: 'Present' }).click();
    await expect(caption(page)).toHaveText('Frame 1 of 3 · 00:00');
    // Both frames are drawn on top of each other while one fades into the other.
    const fade = await shownFrame(page).evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(fade).toBe(`${FADE_MS / 1000}s`);
    await expect(caption(page)).toHaveText('Frame 2 of 3 · 08:00', {
      timeout: HOLD_MS + FADE_MS + 5000,
    });
    await showsFrame(page, FRAMES[1]!);
    await expect(page.locator('.present-frame')).toHaveCount(2);
  },
);

test(
  'tiles meet without a line between them, and a fade never lets the background through',
  editor,
  async ({ page, app }) => {
    // Sizes that put tile edges between pixels, unlike the frames above.
    const frames: Frame[] = [
      { id: 'f01', rect: { x: 1111, y: 777, w: 3333, h: 1875 } },
      { id: 'f02', rect: { x: 2003, y: 1501, w: 3001, h: 1688 } },
    ];
    const slug = await app.tourOn('frame_1', W, H, { frames });
    await open(page, app.origin, slug);
    await page.getByRole('button', { name: 'Present' }).click();
    await page.keyboard.press(' ');

    const seeThrough = () =>
      shownFrame(page).evaluate((el: HTMLCanvasElement) => {
        const { width, height } = el;
        const { data } = el.getContext('2d')!.getImageData(0, 0, width, height);
        const columns = new Map<number, number>();
        const rows = new Map<number, number>();
        let count = 0;
        for (let i = 0; i < width * height; i++) {
          if (data[i * 4 + 3] === 255) continue;
          count++;
          const [x, y] = [i % width, Math.floor(i / width)];
          columns.set(x, (columns.get(x) ?? 0) + 1);
          rows.set(y, (rows.get(y) ?? 0) + 1);
        }
        // Where they are, for a failure's message: a line fills one column or row, a missing
        // tile many.
        const most = (lines: Map<number, number>) =>
          [...lines].sort((a, b) => b[1] - a[1]).slice(0, 8);
        return { count, columns: most(columns), rows: most(rows) };
      });
    await expect(shownFrame(page)).toHaveAttribute('data-id', 'f01');
    await expect(shownFrame(page)).toHaveCSS('opacity', '1');
    expect(await seeThrough()).toEqual({ count: 0, columns: [], rows: [] });

    // Through the whole fade, one of the two frames stays solid.
    const fade = page.evaluate(
      () =>
        new Promise<{ solidest: number; faded: boolean }>((resolve) => {
          let solidest = 1;
          let faded = false;
          const look = () => {
            const all = [...document.querySelectorAll('.present-frame')];
            solidest = Math.min(
              solidest,
              Math.max(...all.map((el) => Number(getComputedStyle(el).opacity))),
            );
            const shown = document.querySelector<HTMLElement>('.present-frame.shown')!;
            const opacity = Number(getComputedStyle(shown).opacity);
            if (shown.dataset.id === 'f02') {
              if (opacity === 1) return resolve({ solidest, faded });
              if (opacity > 0) faded = true;
            }
            requestAnimationFrame(look);
          };
          look();
        }),
    );
    await page.keyboard.press('ArrowRight');
    expect(await fade).toEqual({ solidest: 1, faded: true });
    expect(await seeThrough()).toEqual({ count: 0, columns: [], rows: [] });
  },
);

test('Present is off until the tour has a frame', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H);
  await open(page, app.origin, slug);
  await expect(page.getByRole('button', { name: 'Present' })).toBeDisabled();
});
