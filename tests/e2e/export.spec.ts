/**
 * The export dialog over review (screen 6): what it shows before starting, a real export from
 * start to the finished state, progress and cancelling with a stand-in worker, errors that
 * block export, a failed job, and following a job after a reload.
 */
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Frame, Tour } from '../../src/shared/tour/types.ts';
import { expect, test } from './fixtures/app.ts';
import { disconnected } from './fixtures/page.ts';
import { screen } from './fixtures/screen.ts';
import { standIn } from './fixtures/workers.ts';

const tagged = { tag: '@export' };

const W = 6000;
const H = 4000;
const OUTPUT: Tour['output'] = { width: 1280, height: 720, format: 'png' };
const FRAMES: Frame[] = [
  { id: 'f01', isPrimary: true, rect: { x: 300, y: 300, w: 1280, h: 720 } },
  { id: 'f02', rect: { x: 2400, y: 1600, w: 2560, h: 1440 } },
  { id: 'f03', rect: { x: 4300, y: 2900, w: 1280, h: 720 } },
];

const dialog = (page: Page) => page.getByRole('dialog');
const start = (page: Page) => dialog(page).getByRole('button', { name: 'Start export' });

async function openExport(page: Page, origin: string, slug: string) {
  await page.goto(`${origin}/#/tours/${slug}/export`);
  await expect(dialog(page)).toBeVisible();
  await expect(start(page)).toBeEnabled();
}

test(
  'Export stills crops every frame, then shows where they went and opens the folder',
  tagged,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}/review`);
    await page.getByRole('link', { name: 'Export stills' }).click();
    await expect(page).toHaveURL(/\/export$/);
    await expect(start(page)).toBeEnabled();

    await expect(dialog(page).getByRole('heading', { name: 'Export stills' })).toBeVisible();
    await expect(dialog(page)).toContainText('3 frames · 1280 × 720');
    await expect(dialog(page)).toContainText('PNG (lossless)');
    await expect(dialog(page)).toContainText(/4\.4 MB of .+ free/);
    await expect(
      dialog(page).getByRole('checkbox', { name: /Record fingerprints/ }),
    ).not.toBeChecked();
    // Review stays behind the dialog, and can't be used while it's open.
    await expect(page.locator('.card')).toHaveCount(3);
    const box = (await dialog(page).boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await screen(page, 'Export, ready to export three stills');

    await start(page).click();
    await expect(dialog(page).getByText('Exported 3 frames')).toBeVisible({ timeout: 30_000 });
    await expect(dialog(page)).toContainText(
      new RegExp(`exports/${slug}/ · [\\d.]+ (kB|MB) · with CREDITS.txt`),
    );
    const folder = join(app.workspace.exports, slug);
    for (const file of ['f01.png', 'f02.png', 'f03.png', 'wallpapper.json', 'CREDITS.txt']) {
      await access(join(folder, file));
    }
    const entries = JSON.parse(await readFile(join(folder, 'wallpapper.json'), 'utf8'));
    expect(entries.map((e: { fileName: string }) => e.fileName)).toEqual([
      'f01.png',
      'f02.png',
      'f03.png',
    ]);
    // Stills aren't for a HEIC, so there is no command to build one.
    await expect(dialog(page).getByText(/run this in Terminal/)).toBeHidden();
    await expect(dialog(page).getByRole('button', { name: 'Copy command' })).toBeHidden();
    await screen(page, 'Export, three stills exported');

    await dialog(page).getByRole('button', { name: 'Show export folder' }).click();
    await expect.poll(() => app.revealed).toEqual([folder]);

    await dialog(page).getByRole('button', { name: 'Done' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/tours/${slug}/review$`));
  },
);

test(
  'a dynamic wallpaper export gives the command that builds the HEIC, to copy',
  tagged,
  async ({ page, app }) => {
    // Every engine writes to a clipboard of its own in tests, so read back what the page wrote.
    await page.addInitScript(() => {
      const copied: string[] = [];
      Object.assign(window, { copied });
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text: string) => void copied.push(text) },
      });
    });
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}/review`);
    await page.getByRole('radio', { name: 'Dynamic wallpaper' }).check({ force: true });
    await page.getByRole('link', { name: 'Export for wallpaper' }).click();
    await expect(start(page)).toBeEnabled();
    await expect(dialog(page).getByText(/run this in Terminal/)).toBeHidden();
    await start(page).click();
    await expect(dialog(page).getByText('Exported 3 frames')).toBeVisible({ timeout: 30_000 });

    const folder = join(app.workspace.exports, slug);
    const command = `wallpapper -i ${folder}/wallpapper.json -o ${folder}.heic`;
    await expect(dialog(page).getByText(/run this in Terminal/)).toBeVisible();
    await expect(dialog(page).getByText(command, { exact: true })).toBeVisible();
    const box = (await dialog(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await screen(page, 'Export, a dynamic wallpaper exported, with the HEIC command');

    await dialog(page).getByRole('button', { name: 'Copy command' }).click();
    await expect(dialog(page).getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
      command,
    ]);
  },
);

test(
  'an export without an image credit warns, and a credit added there is in CREDITS.txt',
  tagged,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await openExport(page, app.origin, slug);
    const main = page.getByRole('dialog', { name: 'Export stills' });
    const warning = main.getByText('This tour has no image credit');
    // A warning only: Start export is still there to press.
    await expect(warning).toBeVisible();
    await screen(page, 'Export, a tour with no image credit');

    await main.getByRole('button', { name: 'Add image credit' }).click();
    const credit = page.getByRole('dialog', { name: 'Image credit' });
    await credit.getByRole('textbox', { name: 'Credit', exact: true }).fill('frame_1 credit line');
    await credit
      .getByRole('textbox', { name: "Link to the image's page" })
      .fill('https://example.org/frame_1');
    await credit.getByRole('button', { name: 'Save credit' }).click();
    await expect(credit).toHaveCount(0);
    await expect(warning).toBeHidden();

    await start(page).click();
    await expect(main.getByText('Exported 3 frames')).toBeVisible({ timeout: 30_000 });
    const text = await readFile(join(app.workspace.exports, slug, 'CREDITS.txt'), 'utf8');
    expect(text).toContain('Credit: frame_1 credit line\nSource: https://example.org/frame_1');
  },
);

test.describe('a job that reports progress, then waits', () => {
  // Two of four frames written, then it waits to be cancelled.
  test.use({
    jobs: standIn({
      progress: [
        [0, 4],
        [1, 4],
        [2, 4],
      ],
      stepMs: 300,
      end: 'stall',
    }),
  });
  const four = [...FRAMES, { id: 'f04', rect: { x: 100, y: 2000, w: 1280, h: 720 } }];

  test(
    'shows the frame it is on and the time left, keeps Esc from closing, and Cancel export stops it',
    tagged,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: four });
      await openExport(page, app.origin, slug);
      await start(page).click();
      await expect(dialog(page)).toContainText(`Frame 1 of 4 · exports/${slug}/`);
      await expect(dialog(page)).toContainText('Working out the time left…');
      await expect(dialog(page)).toContainText(`Frame 3 of 4 · exports/${slug}/`);
      await expect(dialog(page)).toContainText(/About .+ left/);
      await expect(dialog(page).locator('progress')).toHaveJSProperty('value', 0.5);
      await screen(page, 'Export, two of four frames written');

      await page.keyboard.press('Escape');
      await expect(dialog(page)).toBeVisible();

      // A reload finds the running export and follows it.
      await page.reload();
      await expect(dialog(page)).toContainText(`Frame 3 of 4 · exports/${slug}/`);

      await dialog(page).getByRole('button', { name: 'Cancel export' }).click();
      await expect(start(page)).toBeEnabled();
      const jobs = await (await page.request.get(`${app.origin}/api/jobs`)).json();
      expect(jobs.running).toBeNull();
      expect(jobs.jobs[0].state).toBe('cancelled');
    },
  );
});

test.describe('a job that fails', () => {
  test.use({ jobs: standIn({ progress: [[0, 3]], end: 'fail' }) });

  test(
    'says the export did not finish, and Try again goes back to the start',
    tagged,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await openExport(page, app.origin, slug);
      await start(page).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(
        "The export didn't finish. Stand-in worker failure",
      );
      await dialog(page).getByRole('button', { name: 'Try again' }).click();
      await expect(start(page)).toBeEnabled();
      await expect(dialog(page).getByRole('alert')).toBeHidden();
    },
  );
});

test(
  'errors that block export are listed instead; a tour with no primary frame is not one',
  tagged,
  async ({ page, app }) => {
    const empty = await app.tourOn('frame_2', W, H, { output: OUTPUT });
    await page.goto(`${app.origin}/#/tours/${empty}/export`);
    await expect(dialog(page).locator('.export-blockers')).toContainText(
      'This tour has no frames yet. Add at least one to export it.',
    );
    await expect(start(page)).toBeDisabled();
    await screen(page, 'Export, blocked by a tour with no frames');

    const unmarked = FRAMES.map((f) => {
      const copy = { ...f };
      delete copy.isPrimary;
      return copy;
    });
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: unmarked });
    await page.goto(`${app.origin}/#/tours/${slug}/export`);
    await expect(start(page)).toBeEnabled();
    await expect(dialog(page).locator('.export-blockers')).toBeHidden();
  },
);

test(
  'in Dynamic wallpaper it is Export for wallpaper; Cancel and Esc go back to review',
  tagged,
  async ({ page, app }) => {
    const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
    await page.goto(`${app.origin}/#/tours/${slug}/review`);
    await page.getByRole('radio', { name: 'Dynamic wallpaper' }).check();
    await page.getByRole('link', { name: 'Export for wallpaper' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Export for wallpaper' })).toBeVisible();

    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/tours/${slug}/review$`));

    await page.getByRole('link', { name: 'Export for wallpaper' }).click();
    await expect(start(page)).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/tours/${slug}/review$`));
  },
);

test('an example tour records fingerprints by default', tagged, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
  // Example tours carry their source's hash; set one as such a tour would.
  const tour = (await (await page.request.get(`${app.origin}/api/tours/${slug}`)).json()) as {
    tour: Tour;
    version: string;
  };
  await page.request.put(`${app.origin}/api/tours/${slug}`, {
    data: { ...tour.tour, source: { ...tour.tour.source, sha256: 'a'.repeat(64) } },
    headers: { 'if-match': `"${tour.version}"` },
  });
  await openExport(page, app.origin, slug);
  await expect(dialog(page).getByRole('checkbox', { name: /Record fingerprints/ })).toBeChecked();
});

test.describe('the server stops while the dialog is open', () => {
  test.use({ disconnectTimeoutMs: 1000 });

  test(
    'the notice shows above the dialog with a working button, and outlives the dialog',
    tagged,
    async ({ page, app }) => {
      const slug = await app.tourOn('frame_1', W, H, { output: OUTPUT, frames: FRAMES });
      await openExport(page, app.origin, slug);
      await app.stop();
      const notice = disconnected(page);
      await expect(notice).toBeVisible();
      await screen(page, 'Export, disconnected from the server');
      // A modal dialog blocks everything outside it, so this click proves the notice is inside.
      await notice.getByRole('button', { name: 'Try now' }).click();
      await expect(notice.getByRole('button', { name: 'Trying…' })).toBeVisible();

      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(notice).toBeVisible();
      await app.start();
      await expect(notice).toHaveCount(0);
    },
  );
});
