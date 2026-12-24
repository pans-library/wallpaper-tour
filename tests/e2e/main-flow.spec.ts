/**
 * The main flow, from the UI alone, at every window size and in every browser: a new image in
 * the workspace is tiled from the Library, the editor opens on a new tour, frames are drawn,
 * named on review, the tour is reopened from the Library, and its stills are exported. The
 * milestone's test: a full tour can be built, saved, reopened and exported.
 *
 * The tile and export jobs are the real ones, on a small generated image and a 1080p output,
 * so the whole flow takes seconds.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/app.ts';
import { screenFlow } from './fixtures/screen.ts';

const flowTags = { tag: ['@library', '@tile-job', '@editor', '@review', '@export'] };

/** Draws a frame with the Add Frame tool, from one point to another, as shares of the image. */
async function drawFrame(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.locator('.editor-stage').boundingBox())!;
  const at = ([fx, fy]: [number, number]) => ({
    x: box.x + box.width * fx,
    y: box.y + box.height * fy,
  });
  const a = at(from);
  const b = at(to);
  // Deselect first: the selected frame's label sits under it, where the next drag may start.
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

const editorReady = (page: Page) =>
  page.waitForFunction(
    () => window.wallpaperTour?.editor?.viewer.world.getItemAt(0)?.getFullyLoaded() === true,
  );

test(
  'a tour is built, saved, reopened and exported from the UI alone',
  flowTags,
  async ({ page, app }) => {
    test.slow();
    const flow = screenFlow(page, 'Main flow');
    await app.addSource('frame_1', 4000, 2500);

    // Library → tile job → the editor, on a new tour.
    await page.goto(`${app.origin}/#/`);
    await page
      .getByRole('row', { name: /Frame 1/ })
      .getByRole('link', { name: 'Open' })
      .click();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/, { timeout: 30_000 });
    await editorReady(page);

    // A smaller output, then three frames.
    await page.getByRole('button', { name: /^Output size 5120 × 2880/ }).click();
    await page
      .getByRole('dialog', { name: 'Output size' })
      .getByRole('radio', { name: /1080p display/ })
      .check();
    await expect(page.getByRole('button', { name: /^Output size 1920 × 1080/ })).toBeVisible();
    // Inside the image wherever the window puts it: the whole image is shown, centred.
    await drawFrame(page, [0.3, 0.3], [0.42, 0.4]);
    await drawFrame(page, [0.5, 0.45], [0.62, 0.55]);
    await drawFrame(page, [0.6, 0.6], [0.7, 0.68]);
    await expect(page.locator('.filmstrip .thumb')).toHaveCount(3);
    await flow.step('Three frames drawn in the editor');

    // Review: name the first frame.
    await page.getByRole('link', { name: 'Review frames →' }).click();
    await expect(page.locator('.card')).toHaveCount(3);
    const name = page.getByRole('textbox', { name: 'Frame 1 name' });
    await name.fill('frame_1');
    await name.press('Enter');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await flow.step('Named on review');

    // Reopen from the Library: everything was saved.
    await page.goto(`${app.origin}/#/`);
    await page
      .getByRole('row', { name: /Frame 1/ })
      .getByRole('link', { name: 'Open tour' })
      .click();
    await editorReady(page);
    await expect(page.locator('.filmstrip .thumb')).toHaveCount(3);
    await expect(page.locator('.filmstrip .thumb').first()).toHaveAccessibleName(
      'Frame 1: frame_1',
    );
    await expect(page.getByRole('button', { name: /^Output size 1920 × 1080/ })).toBeVisible();

    // Export the stills. A tour built in the editor has no primary frame yet; the dialog says so
    // and offers the fix.
    await page.getByRole('link', { name: 'Review frames →' }).click();
    await page.getByRole('link', { name: 'Export stills' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Use frame 1' }).click();
    await dialog.getByRole('button', { name: 'Start export' }).click();
    await expect(dialog.getByText('Exported 3 frames')).toBeVisible({ timeout: 30_000 });
    await flow.step('Exported');

    const folder = join(app.workspace.exports, 'frame-1-tour');
    const entries = JSON.parse(await readFile(join(folder, 'wallpapper.json'), 'utf8')) as {
      fileName: string;
      isPrimary: boolean;
      time: string;
    }[];
    expect(entries).toEqual([
      {
        fileName: 'f01.png',
        isPrimary: true,
        isForLight: false,
        isForDark: false,
        time: '00:00:00',
      },
      {
        fileName: 'f02.png',
        isPrimary: false,
        isForLight: false,
        isForDark: false,
        time: '08:00:00',
      },
      {
        fileName: 'f03.png',
        isPrimary: false,
        isForLight: false,
        isForDark: false,
        time: '16:00:00',
      },
    ]);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour\/review$/);
  },
);
