/**
 * The editor's title island: output size presets and a custom size (frames reshape around their
 * centres), renaming, and saving, including two tabs saving the same tour.
 */
import type { Page } from '@playwright/test';
import { centreOf } from '../../src/shared/tour/frames.ts';
import { heightForWidth } from '../../src/shared/tour/rules.ts';
import type { Tour } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { screen } from './fixtures/screen.ts';

const editor = { tag: '@editor' };

const W = 6000;
const H = 4000;
const FRAME = { id: 'f01', rect: { x: 1000, y: 1000, w: 2560, h: 1440 } };

/**
 * Waits on loading an editor or finishing a save. Generous, because with every viewport size
 * running at once a second tab's viewer can take several seconds to open; the behaviour checked
 * is the same either way.
 */
const SLOW = { timeout: 20_000 };

async function open(page: Page, origin: string, slug: string) {
  await page.goto(`${origin}/#/tours/${slug}`);
  await expect(page.getByRole('status')).toHaveText('Saved', SLOW);
}

async function saved(page: Page, origin: string, slug: string): Promise<Tour> {
  await expect(page.getByRole('status')).toHaveText('Saved', SLOW);
  return (await (await page.request.get(`${origin}/api/tours/${slug}`)).json()).tour;
}

test(
  'a preset changes the output size and reshapes frames around their centres',
  editor,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { frames: [FRAME] });
    await open(page, app.origin, slug);

    await page.getByRole('button', { name: /^Output size 5120 × 2880/ }).click();
    const panel = page.getByRole('dialog', { name: 'Output size' });
    await expect(panel.getByRole('radio', { name: /5K display/ })).toBeChecked();
    // Everything in the panel sits inside it, at every window size.
    const outside = await panel.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll('*')]
        .filter((child) => child.checkVisibility())
        .filter((child) => {
          const r = child.getBoundingClientRect();
          return (
            r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5
          );
        })
        .map((child) => `${child.tagName.toLowerCase()}.${child.className}`);
    });
    expect(outside).toEqual([]);
    await screen(page, 'Editor, output size panel');
    await panel.getByRole('radio', { name: /14-inch MacBook Pro/ }).check();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('button', { name: /^Output size 3024 × 1964/ })).toBeVisible();

    const tour = await saved(page, app.origin, slug);
    expect(tour.output).toMatchObject({ width: 3024, height: 1964 });
    const rect = tour.frames[0]!.rect;
    expect(Math.abs(rect.h - heightForWidth(rect.w, tour.output))).toBeLessThanOrEqual(1);
    const before = centreOf(FRAME.rect);
    const after = centreOf(rect);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  },
);

test('a custom size is checked, then applied', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H);
  await open(page, app.origin, slug);
  await page.getByRole('button', { name: /^Output size/ }).click();
  const panel = page.getByRole('dialog', { name: 'Output size' });
  await panel.getByRole('spinbutton', { name: 'Width in pixels' }).fill('8');
  await panel.getByRole('button', { name: 'Use this size' }).click();
  await expect(panel.getByRole('alert')).toContainText('from 16 to 16,384 pixels');
  await expect(panel.getByRole('radio', { name: 'Custom' })).toBeChecked();
  await screen(page, 'Editor, custom output size out of range');

  await panel.getByRole('spinbutton', { name: 'Width in pixels' }).fill('2000');
  await panel.getByRole('spinbutton', { name: 'Height in pixels' }).fill('1000');
  await panel.getByRole('button', { name: 'Use this size' }).click();
  await expect(panel).toBeHidden();
  expect((await saved(page, app.origin, slug)).output).toMatchObject({ width: 2000, height: 1000 });

  // Escape closes the panel without changing anything.
  await page.getByRole('button', { name: /^Output size 2000 × 1000/ }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('the tour is renamed from its title, and Escape cancels', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H);
  await open(page, app.origin, slug);
  await page.getByRole('button', { name: /rename the tour/ }).click();
  await page.getByRole('textbox', { name: 'Tour name' }).fill('Ignored');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /rename the tour/ }).click();
  await page.getByRole('textbox', { name: 'Tour name' }).fill('Frame tour, renamed');
  await screen(page, 'Editor, renaming the tour');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Frame tour, renamed');
  expect((await saved(page, app.origin, slug)).name).toBe('Frame tour, renamed');
});

test(
  'two tabs: the later save sees the conflict and settles it',
  editor,
  async ({ page, app, context }) => {
    // Two editors and four saves: more than the default time when every size runs at once.
    test.slow();
    const slug = await app.tourOn('frame_1', W, H);
    const other = await context.newPage();
    await open(page, app.origin, slug);
    await open(other, app.origin, slug);

    const rename = async (p: Page, name: string) => {
      await p.getByRole('button', { name: /rename the tour/ }).click();
      await p.getByRole('textbox', { name: 'Tour name' }).fill(name);
      await p.keyboard.press('Enter');
    };
    await rename(other, 'From the other tab');
    expect((await saved(other, app.origin, slug)).name).toBe('From the other tab');

    await rename(page, 'From this tab');
    const banner = page.getByRole('alertdialog', { name: 'This tour changed somewhere else' });
    await expect(banner).toBeVisible(SLOW);
    await expect(page.getByRole('status')).toHaveText('Not saved: changed elsewhere');
    await screen(page, 'Editor, tour changed somewhere else');
    // Nothing was overwritten while the conflict stands.
    let tour = (await (await page.request.get(`${app.origin}/api/tours/${slug}`)).json()).tour;
    expect(tour.name).toBe('From the other tab');

    await banner.getByRole('button', { name: 'Keep this version' }).click();
    expect((await saved(page, app.origin, slug)).name).toBe('From this tab');

    // The other tab now conflicts in turn, and loads the saved file instead.
    await rename(other, 'Lost edit');
    const otherBanner = other.getByRole('alertdialog');
    await otherBanner.getByRole('button', { name: 'Load the saved one' }).click();
    await expect(other.getByRole('heading', { level: 1 })).toHaveText('From this tab', SLOW);
    tour = (await (await page.request.get(`${app.origin}/api/tours/${slug}`)).json()).tour;
    expect(tour.name).toBe('From this tab');
  },
);
