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

/** The colour at the middle of the frame on show, against the gradient at the frame's centre. */
async function showsFrame(page: Page, frame: Frame) {
  await expect(shownFrame(page)).toHaveAttribute('data-id', frame.id);
  const rgb = await shownFrame(page).evaluate((el: HTMLCanvasElement) => {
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

    await page.keyboard.press(' ');
    await expect(page.getByRole('button', { name: 'Play' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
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

test('Present is off until the tour has a frame', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H);
  await open(page, app.origin, slug);
  await expect(page.getByRole('button', { name: 'Present' })).toBeDisabled();
});
