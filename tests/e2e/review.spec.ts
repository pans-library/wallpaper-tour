/**
 * The review storyboard: a card per frame in tour order, with its thumbnail, number, name,
 * position, scale and estimated size; rename and reorder save to tour.json; the page never
 * loads OpenSeadragon. Thumbnail pixels are compared with the gradient's expected colours with
 * a tolerance, never exactly.
 */
import type { Locator, Page } from '@playwright/test';
import { closeTo, expectedColour } from '../helpers/source-image.ts';
import type { Frame, Tour } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { failRequest } from './fixtures/requests.ts';
import { screen } from './fixtures/screen.ts';

const review = { tag: '@review' };

const W = 6000;
const H = 4000;
/** 1280 × 720 output, so frames come out at 1×, 2× and an enlarged 0.5×. */
const OUTPUT: Tour['output'] = { width: 1280, height: 720, format: 'png' };
const FRAMES: Frame[] = [
  { id: 'f01', label: 'frame_1', rect: { x: 300, y: 300, w: 1280, h: 720 } },
  { id: 'f02', rect: { x: 2400, y: 1600, w: 2560, h: 1440 } },
  { id: 'f03', rect: { x: 4300, y: 2900, w: 640, h: 360 } },
];

async function open(page: Page, origin: string, slug: string) {
  await page.goto(`${origin}/#/tours/${slug}/review`);
  await expect(page.locator('.card')).toHaveCount(FRAMES.length);
}

const cards = (page: Page) => page.locator('.card');
const ids = (page: Page) => cards(page).evaluateAll((els) => els.map((el) => el.dataset.id));

async function saved(page: Page, origin: string, slug: string): Promise<Frame[]> {
  const res = await page.request.get(`${origin}/api/tours/${slug}`);
  return ((await res.json()) as { tour: Tour }).tour.frames;
}

test(
  'cards show each frame in tour order: thumbnail, number, name, position, scale and size',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await open(page, app.origin, slug);

    await expect(page.getByRole('heading', { name: 'Review frames · frame_1 tour' })).toBeVisible();
    await expect(page.getByText('3 frames · drag cards to reorder')).toBeVisible();
    await expect(cards(page).locator('.card-number')).toHaveText(['1', '2', '3']);
    await expect(page.getByRole('textbox', { name: 'Frame 1 name' })).toHaveValue('frame_1');
    await expect(page.getByRole('textbox', { name: 'Frame 2 name' })).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Frame 2 name' })).toHaveAttribute(
      'placeholder',
      'Frame 2',
    );
    await expect(cards(page).locator('.card-position')).toHaveText([
      'x 300 · y 300',
      'x 2,400 · y 1,600',
      'x 4,300 · y 2,900',
    ]);
    await expect(cards(page).locator('.card-scale')).toHaveText(['1×', '2×', '0.5× enlarged']);
    await expect(cards(page).locator('.card-scale.warn')).toHaveCount(1);
    // 1280 × 720 × 1.6 bytes per pixel, the starting figure for a PNG frame.
    await expect(cards(page).first().locator('.card-size')).toHaveText('~1.5 MB');
    await expect(page.getByText('Est. stills 4.4 MB')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Export stills' })).toBeVisible();

    // Each card's border is its frame's palette colour, as on the image and filmstrip.
    const colours = await cards(page).evaluateAll((els) =>
      els.map((el) => getComputedStyle(el.querySelector('.card-thumb')!).borderBottomColor),
    );
    expect(new Set(colours).size).toBe(3);

    // Each thumbnail shows its frame: sample points away from the number badge.
    for (const [i, frame] of FRAMES.entries()) {
      const canvas = cards(page).nth(i).locator('canvas');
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
        expect(closeTo(rgb, expected, 12), `${frame.id} at ${fx},${fy}: ${rgb}`).toBe(true);
      }
    }

    // Thumbnails come from the tile cache alone: the viewer's code never loads.
    await expect(page.locator('.openseadragon-container')).toHaveCount(0);
    const scripts = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((e) => e.name),
    );
    expect(scripts.filter((url) => /\/assets\/editor-/.test(url))).toEqual([]);
    await screen(page, 'Review, storyboard with three frames, one enlarged');
  },
);

test(
  'renaming a card saves the name; clearing it goes back to the number',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await open(page, app.origin, slug);

    const second = page.getByRole('textbox', { name: 'Frame 2 name' });
    await second.fill('frame_2');
    await second.press('Enter');
    await expect.poll(async () => (await saved(page, app.origin, slug))[1]?.label).toBe('frame_2');
    await expect(page.getByRole('status')).toHaveText('Saved');

    // Escape puts back the saved name without saving what was typed.
    await second.fill('something else');
    await second.press('Escape');
    await expect(second).toHaveValue('frame_2');

    const first = page.getByRole('textbox', { name: 'Frame 1 name' });
    await first.fill('  ');
    await first.press('Tab');
    await expect.poll(async () => (await saved(page, app.origin, slug))[0]?.label).toBeUndefined();
    await expect(first).toHaveValue('');
    await expect(first).toHaveAttribute('placeholder', 'Frame 1');
  },
);

test(
  'thumbnails arriving while a name or time is typed leave the field, its text and caret alone',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });

    /** Types `before`, moves the caret `back`, lets the thumbnails in, then types `rest`. */
    const typeAcrossRedraw = async (label: string, before: string, back: number, rest: string) => {
      const dzi = await failRequest(page, 'GET', /\.dzi$/, { hold: true });
      await open(page, app.origin, slug);
      const field = page.getByRole('textbox', { name: label });
      await field.click();
      await page.keyboard.type(before);
      for (let i = 0; i < back; i++) await page.keyboard.press('ArrowLeft');
      await expect.poll(() => dzi.hits()).toBe(1);
      await expect(page.locator('.card-image[data-drawn]')).toHaveCount(0);

      await dzi.release();
      await expect(page.locator('.card-image[data-drawn]')).toHaveCount(FRAMES.length);
      await expect(field).toBeFocused();
      await page.keyboard.type(rest);
      await page.keyboard.press('Enter');
    };

    await typeAcrossRedraw('Frame 2 name', 'frame2', 1, '_');
    await expect.poll(async () => (await saved(page, app.origin, slug))[1]?.label).toBe('frame_2');

    // The view is remembered, so the time fields are there again after the reload.
    await page.getByRole('radio', { name: 'Dynamic wallpaper' }).check();
    await page.goto('about:blank');
    await typeAcrossRedraw('Frame 2 time', '930', 2, ':');
    await expect.poll(async () => (await saved(page, app.origin, slug))[1]?.time).toBe('09:30:00');
  },
);

test(
  'cards added, removed and reordered around a name being typed leave it alone',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await open(page, app.origin, slug);
    const name = page.locator('.card[data-id="f02"] .card-name');
    await name.click();
    await page.keyboard.type('frame');

    /** Changes the tour to these frames, in this order; `f04` is new. */
    const arrange = async (order: string[]) => {
      await page.evaluate((order) => {
        window.wallpaperTour!.review!.session.change((tour) => ({
          ...tour,
          frames: order.map(
            (id) => tour.frames.find((f) => f.id === id) ?? { ...tour.frames[0]!, id },
          ),
        }));
      }, order);
      expect(await ids(page)).toEqual(order);
      await expect(name).toBeFocused();
    };
    await arrange(['f03', 'f01', 'f02']);
    await arrange(['f02', 'f01', 'f04', 'f03']);
    await arrange(['f04', 'f02', 'f03']);

    await page.keyboard.type('_2');
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await saved(page, app.origin, slug)).find((f) => f.id === 'f02')?.label)
      .toBe('frame_2');
  },
);

test(
  'dragging a card, or Alt with an arrow key, reorders the tour',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await open(page, app.origin, slug);
    const handle = (i: number) => cards(page).nth(i).locator('.card-thumb');

    // Card 1 dropped on the right half of card 3 goes after it.
    const third = (await cards(page).nth(2).boundingBox())!;
    await handle(0).dragTo(cards(page).nth(2), {
      targetPosition: { x: third.width - 8, y: third.height / 2 },
    });
    expect(await ids(page)).toEqual(['f02', 'f03', 'f01']);
    await expect(cards(page).locator('.card-number')).toHaveText(['1', '2', '3']);
    // A frame's name moves with it; numbers stay in tour order.
    await expect(page.getByRole('textbox', { name: 'Frame 3 name' })).toHaveValue('frame_1');

    await page.locator('.card[data-id="f01"] .card-thumb').focus();
    await page.keyboard.press('Alt+ArrowLeft');
    expect(await ids(page)).toEqual(['f02', 'f01', 'f03']);
    await expect(page.locator('.card[data-id="f01"] .card-thumb')).toBeFocused();
    await expect
      .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.id))
      .toEqual(['f02', 'f01', 'f03']);
  },
);

test(
  'Review frames opens the storyboard with the editor’s last change, and Back returns',
  { tag: ['@review', '@editor'] },
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}`);
    await page.waitForFunction(
      () => window.wallpaperTour?.editor?.viewer.world.getItemAt(0)?.getFullyLoaded() === true,
    );
    // A nudge, then straight to review: its save is still on its way as the editor closes.
    await page.locator('.filmstrip .thumb').first().click();
    await page.keyboard.press('Shift+ArrowRight');
    await page.getByRole('link', { name: 'Review frames →' }).click();
    await expect(page).toHaveURL(/#\/tours\/[^/]+\/review$/);
    await expect(cards(page).first().locator('.card-position')).toHaveText('x 310 · y 300');
    await expect(page.getByRole('status')).toHaveText('Saved');

    await page.getByRole('link', { name: 'Back to editor' }).click();
    await expect(page).toHaveURL(new RegExp(`#/tours/${slug}$`));
    await expect(page.locator('.filmstrip .thumb')).toHaveCount(3);
  },
);

test(
  'a tour with no frames says so and links back to the editor',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H);
    await page.goto(`${app.origin}/#/tours/${slug}/review`);
    await expect(page.getByText('This tour has no frames yet.', { exact: false })).toBeVisible();
    await expect(page.locator('.card')).toHaveCount(0);
    await expect(page.getByText(/drag cards to reorder/)).toBeHidden();
    await expect(
      page.locator('.review-empty').getByRole('link', { name: 'Back to editor' }),
    ).toBeVisible();
    await screen(page, 'Review, a tour with no frames');
  },
);

test(
  'an unknown tour shows a page that leads back to the Library',
  review,
  async ({ page, app }) => {
    await page.goto(`${app.origin}/#/tours/no-such-tour/review`);
    await expect(page.getByRole('heading', { name: 'Tour not found' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to Library' }).last().click();
    await expect(page).toHaveURL(/#\/$/);
  },
);

test(
  'with many frames the page scrolls and never overflows sideways',
  review,
  async ({ page, app }) => {
    const many: Frame[] = Array.from({ length: 13 }, (_, i) => ({
      id: `f${String(i + 1).padStart(2, '0')}`,
      rect: { x: 200 + (i % 4) * 1400, y: 300 + Math.floor(i / 4) * 900, w: 1280, h: 720 },
    }));
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: many });
    await page.goto(`${app.origin}/#/tours/${slug}/review`);
    await expect(cards(page)).toHaveCount(13);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways).toBeLessThanOrEqual(0);
    await expect(page.getByRole('link', { name: 'Export stills' })).toBeInViewport();
    await cards(page).last().scrollIntoViewIfNeeded();
    await expect(cards(page).last()).toBeInViewport();
  },
);

test.describe('stills or dynamic wallpaper', () => {
  const dynamic = (page: Page) => page.getByRole('radio', { name: 'Dynamic wallpaper' });
  const stills = (page: Page) => page.getByRole('radio', { name: 'Stills only' });
  const time = (page: Page, n: number) => page.getByRole('textbox', { name: `Frame ${n} time` });

  test(
    'Stills only is the default; Dynamic wallpaper shows times, primary and Spread, and is remembered',
    review,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await open(page, app.origin, slug);
      await expect(stills(page)).toBeChecked();
      await expect(time(page, 1)).toBeHidden();
      await expect(page.getByRole('radio', { name: 'Frame 1 is the primary frame' })).toBeHidden();
      await expect(page.getByRole('button', { name: 'Spread times evenly' })).toBeHidden();
      await expect(page.getByRole('link', { name: 'Export stills' })).toBeVisible();

      await dynamic(page).check();
      await expect(time(page, 1)).toBeVisible();
      const spread = page.getByRole('button', { name: 'Spread times evenly' });
      await expect(spread).toBeVisible();
      // Spread sits beside the switch and keeps the bar's height: neither is taller.
      const height = async (l: Locator) => (await l.boundingBox())!.height;
      expect(
        Math.abs((await height(spread)) - (await height(page.locator('.segmented')))),
      ).toBeLessThanOrEqual(1);
      await expect(page.getByText('Needs macOS and wallpapper to build the HEIC')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Export for wallpaper' })).toBeVisible();
      // 3 frames × 12.9 MB, the measured HEIC figure per 5K frame.
      await expect(page.getByText('Est. frames 4.4 MB · HEIC 38.7 MB')).toBeVisible();
      // Frames without a time show their spread time as a placeholder.
      await expect(time(page, 2)).toHaveValue('');
      await expect(time(page, 2)).toHaveAttribute('placeholder', '08:00');
      await screen(page, 'Review, dynamic wallpaper with times and the primary frame');

      // The view isn't part of tour.json, but a reload keeps it.
      await page.reload();
      await expect(dynamic(page)).toBeChecked();
      await stills(page).check();
      await page.reload();
      await expect(stills(page)).toBeChecked();
      expect((await saved(page, app.origin, slug)).some((f) => f.time)).toBe(false);
    },
  );

  test(
    'with no primary frame marked the first one is, unwritten, until another is picked',
    review,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await open(page, app.origin, slug);
      await dynamic(page).check();
      const primary = (n: number) =>
        page.getByRole('radio', { name: `Frame ${n} is the primary frame` });
      await expect(primary(1)).toBeChecked();
      for (const f of await saved(page, app.origin, slug))
        expect(f).not.toHaveProperty('isPrimary');

      await primary(2).check();
      await expect(primary(1)).not.toBeChecked();
      await expect
        .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.isPrimary === true))
        .toEqual([false, true, false]);
    },
  );

  test('the primary radio marks exactly one frame', review, async ({ page, app }) => {
    const frames = FRAMES.map((f, i) => (i === 0 ? { ...f, isPrimary: true } : f));
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames });
    await open(page, app.origin, slug);
    await dynamic(page).check();
    const primary = (n: number) =>
      page.getByRole('radio', { name: `Frame ${n} is the primary frame` });
    await expect(primary(1)).toBeChecked();
    await primary(3).check();
    await expect(primary(1)).not.toBeChecked();
    await expect
      .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.isPrimary === true))
      .toEqual([false, false, true]);
    // Unmarked frames leave the field out rather than writing false.
    expect((await saved(page, app.origin, slug))[0]).not.toHaveProperty('isPrimary');
  });

  test(
    'a time set by hand saves to the minute; a wrong one is refused; empty goes back to the spread',
    review,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await open(page, app.origin, slug);
      await dynamic(page).check();
      await time(page, 2).fill('9:30');
      await time(page, 2).press('Enter');
      await expect(time(page, 2)).toHaveValue('09:30');
      await expect
        .poll(async () => (await saved(page, app.origin, slug))[1]?.time)
        .toBe('09:30:00');

      await time(page, 3).fill('25:00');
      await time(page, 3).press('Tab');
      await expect(time(page, 3)).toHaveAttribute('aria-invalid', 'true');
      await expect(time(page, 3)).toHaveAttribute('title', /Enter a time of day as HH:MM/);
      await expect(page.getByRole('status').first()).toHaveText('Saved');
      await screen(page, "Review, a time it can't read");
      expect((await saved(page, app.origin, slug))[2]?.time).toBeUndefined();
      // Escape puts the saved value back.
      await time(page, 3).focus();
      await time(page, 3).press('Escape');
      await expect(time(page, 3)).toHaveValue('');
      await expect(time(page, 3)).not.toHaveAttribute('aria-invalid');

      await time(page, 2).fill('');
      await time(page, 2).press('Enter');
      await expect.poll(async () => (await saved(page, app.origin, slug))[1]?.time).toBeUndefined();
      await expect(time(page, 2)).toHaveAttribute('placeholder', '08:00');
    },
  );

  test(
    'Spread applies at once when no time was set by hand, and Undo puts the times back',
    review,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await open(page, app.origin, slug);
      await dynamic(page).check();
      await page.getByRole('button', { name: 'Spread times evenly' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText('Times spread evenly.')).toBeVisible();
      await expect
        .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.time))
        .toEqual(['00:00:00', '08:00:00', '16:00:00']);
      await expect(time(page, 2)).toHaveValue('08:00');

      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(page.getByText('Times spread evenly.')).toBeHidden();
      await expect
        .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.time))
        .toEqual([undefined, undefined, undefined]);
    },
  );

  test(
    'Spread asks before replacing times set by hand, listing each change',
    review,
    async ({ page, app }) => {
      const frames = FRAMES.map((f, i) => (i === 1 ? { ...f, time: '09:30:00' } : f));
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames });
      await open(page, app.origin, slug);
      await dynamic(page).check();
      await page.getByRole('button', { name: 'Spread times evenly' }).click();

      const dialog = page.getByRole('dialog', { name: 'Replace times set by hand?' });
      await expect(dialog).toBeVisible();
      // Only frame 2 changes; the others already sit at their spread times.
      await expect(dialog.locator('.spread-row')).toHaveCount(1);
      await expect(dialog.locator('.spread-row')).toContainText('Frame 2');
      await expect(dialog.locator('.spread-row')).toContainText('09:30 → 08:00');
      await expect(dialog.locator('.spread-row')).toContainText('set by hand');
      await expect(dialog.getByText('2 other frames keep their times.')).toBeVisible();
      await expect(dialog.locator('canvas')).toHaveAttribute('data-drawn', /.+/);
      await screen(page, 'Review, Spread asking before it replaces a time set by hand');

      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect((await saved(page, app.origin, slug))[1]?.time).toBe('09:30:00');

      await page.getByRole('button', { name: 'Spread times evenly' }).click();
      await dialog.getByRole('button', { name: 'Spread times' }).click();
      await expect
        .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.time))
        .toEqual(['00:00:00', '08:00:00', '16:00:00']);
      // Still undoable after confirming.
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect
        .poll(async () => (await saved(page, app.origin, slug)).map((f) => f.time))
        .toEqual([undefined, '09:30:00', undefined]);
    },
  );
});

test.describe('guidance notes', () => {
  const dynamic = (page: Page) => page.getByRole('radio', { name: 'Dynamic wallpaper' });
  const note = (page: Page, code: string) => page.locator(`.review-note[data-code="${code}"]`);
  const grid = (n: number): Frame[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `f${String(i + 1).padStart(2, '0')}`,
      rect: { x: 100 + (i % 6) * 900, y: 100 + Math.floor(i / 6) * 600, w: 640, h: 360 },
    }));

  test(
    'more than 24 frames gets a note in Dynamic wallpaper only, and a dismissed note stays away',
    review,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: grid(26) });
      await page.goto(`${app.origin}/#/tours/${slug}/review`);
      await expect(page.locator('.card')).toHaveCount(26);
      await expect(note(page, 'manyFrames')).toHaveCount(0);

      await dynamic(page).check();
      await expect(note(page, 'manyFrames')).toHaveText(
        /This tour has 26 frames. macOS may not show more than 24 in a day/,
      );
      // 26 frames spread over 24 hours put some in the same hour.
      await expect(note(page, 'sameHour').first()).toBeVisible();
      await screen(page, 'Review, notes for 26 frames in a dynamic wallpaper');

      await note(page, 'manyFrames').getByRole('button', { name: 'Dismiss' }).click();
      await expect(note(page, 'manyFrames')).toHaveCount(0);
      await page.reload();
      await expect(page.locator('.card')).toHaveCount(26);
      await expect(note(page, 'sameHour').first()).toBeVisible();
      await expect(note(page, 'manyFrames')).toHaveCount(0);
    },
  );

  test(
    'two frames in one hour get a note and marked times; Spread clears it',
    review,
    async ({ page, app }) => {
      const frames = FRAMES.map((f, i) => (i === 1 ? { ...f, time: '00:30:00' } : f));
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames });
      await open(page, app.origin, slug);
      await dynamic(page).check();
      await expect(note(page, 'sameHour')).toHaveText(/2 frames start in the 00:00 hour/);
      await expect(page.locator('.card-time.warn')).toHaveCount(2);
      await expect(page.getByRole('textbox', { name: 'Frame 3 time' })).not.toHaveClass(/warn/);
      // Notes never block: export is still there.
      await expect(page.getByRole('link', { name: 'Export for wallpaper' })).toBeVisible();

      await page.getByRole('button', { name: 'Spread times evenly' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Spread times' }).click();
      await expect(note(page, 'sameHour')).toHaveCount(0);
      await expect(page.locator('.card-time.warn')).toHaveCount(0);
    },
  );

  test(
    'an output past 6K, or an export of several gigabytes, gets a note in either view',
    review,
    async ({ page, app }) => {
      const big = await app.tourOn('frame_1', W, H, {
        output: { width: 7680, height: 4320, format: 'png' },
        frames: [{ id: 'f01', rect: { x: 0, y: 0, w: 5760, h: 3240 } }],
      });
      await page.goto(`${app.origin}/#/tours/${big}/review`);
      await expect(note(page, 'largeOutput')).toHaveText(
        /The output is 7,680 × 4,320 px, beyond 6K. Each frame comes to about 53.1 MB/,
      );
      await screen(page, 'Review, a note on an output past 6K');

      const many = await app.tourOn('frame_2', W, H, {
        output: { width: 5120, height: 2880, format: 'png' },
        frames: grid(90).map((f) => ({ ...f, rect: { ...f.rect, w: 1600, h: 900 } })),
      });
      await page.goto(`${app.origin}/#/tours/${many}/review`);
      await expect(note(page, 'largeExport')).toHaveText(/This export comes to about 2.1 GB/);
      await expect(note(page, 'largeOutput')).toHaveCount(0);
    },
  );
});

test(
  'the image credit and its link are added on review, saved, and can be edited',
  review,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await open(page, app.origin, slug);
    const source = async () => {
      const res = await page.request.get(`${app.origin}/api/tours/${slug}`);
      const { credit, url } = ((await res.json()) as { tour: Tour }).tour.source;
      return { credit, url };
    };

    await page.getByRole('button', { name: 'Add image credit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Image credit' });
    await dialog
      .getByRole('textbox', { name: 'Credit', exact: true })
      .fill(' frame_1 credit line ');
    const link = dialog.getByRole('textbox', { name: "Link to the image's page" });
    await link.fill('example.org');
    await dialog.getByRole('button', { name: 'Save credit' }).click();
    // Not a full address: the dialog stays, says so, and nothing is saved.
    await expect(dialog.getByText('Enter a full web address')).toBeVisible();
    await expect(link).toBeFocused();
    await screen(page, 'Review, adding an image credit');
    await link.fill('https://example.org/frame_1');
    await link.press('Enter');
    await expect(dialog).toHaveCount(0);

    const shown = page.getByRole('button', { name: 'Image: frame_1 credit line' });
    await expect(shown).toBeVisible();
    await expect
      .poll(source)
      .toEqual({ credit: 'frame_1 credit line', url: 'https://example.org/frame_1' });

    await shown.click();
    await expect(link).toHaveValue('https://example.org/frame_1');
    await dialog.getByRole('textbox', { name: 'Credit', exact: true }).fill('');
    await link.fill('');
    await dialog.getByRole('button', { name: 'Save credit' }).click();
    await expect(page.getByRole('button', { name: 'Add image credit' })).toBeVisible();
    await expect.poll(source).toEqual({});
  },
);
