/**
 * The tile job screen (screen 3) against the real server and a real EventSource.
 *
 * Asserts the shape of what the browser sees, not timings: progress comes as named `job`
 * events, never goes backwards, ends exactly once, and the page closes the stream so the
 * browser doesn't reconnect and replay the end. A finished build opens the editor on a new tour.
 */
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/app.ts';
import { screen, screenFlow } from './fixtures/screen.ts';

const tileJob = { tag: '@tile-job' };

const SLOW_WORKER = fileURLToPath(new URL('../fixtures/workers/slow.ts', import.meta.url));

interface StreamLog {
  opened: number;
  closed: number;
  named: { state: string; done: number | null; total: number | null }[];
  unnamed: number;
}

/** Records every EventSource the page opens: its `job` events, unnamed messages, closes. */
async function recordStreams(page: Page) {
  await page.addInitScript(() => {
    const log: StreamLog = { opened: 0, closed: 0, named: [], unnamed: 0 };
    (window as unknown as { streamLog: StreamLog }).streamLog = log;
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        log.opened++;
        this.addEventListener('job', (e) => {
          const job = JSON.parse((e as MessageEvent<string>).data);
          log.named.push({
            state: job.state,
            done: job.progress?.done ?? null,
            total: job.progress?.total ?? null,
          });
        });
        this.addEventListener('message', () => log.unnamed++);
      }
      override close() {
        log.closed++;
        super.close();
      }
    };
  });
  return () =>
    page.evaluate(() => structuredClone((window as unknown as { streamLog: StreamLog }).streamLog));
}

test.describe('a real tile build', () => {
  // Report progress as often as possible, so a small source still sends several events.
  test.use({ jobs: { progressThrottleMs: 0, workerProgressMs: 10 } });

  test('streams progress, ends once, and opens the editor', tileJob, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 3000, 2000);
    const streams = await recordStreams(page);
    await page.goto(`${app.origin}/#/`);
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);

    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/, { timeout: 30_000 });
    const log = await streams();
    expect(log.unnamed, 'events must be named `job`').toBe(0);
    expect(log.opened, 'one stream, no reconnects').toBe(1);
    expect(log.closed).toBe(1);
    expect(log.named.length).toBeGreaterThanOrEqual(2);
    expect(log.named.filter((e) => e.state !== 'running')).toEqual([
      expect.objectContaining({ state: 'done' }),
    ]);
    expect(log.named.at(-1)!.state).toBe('done');
    const progress = log.named.filter((e) => e.total !== null);
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]!.done!).toBeGreaterThanOrEqual(progress[i - 1]!.done!);
      expect(progress[i]!.total).toBe(progress[0]!.total);
    }
    expect(progress.at(-1)!.done).toBe(progress.at(-1)!.total);

    const { tour } = await (await page.request.get(`${app.origin}/api/tours/frame-1-tour`)).json();
    expect(tour.source).toMatchObject({ path: source, width: 3000, height: 2000 });

    // The editor replaced the tile page in history, so Back skips the finished job.
    await page.goBack();
    await expect(page).toHaveURL(/#\/$/);
  });
});

test.describe('a job that waits', () => {
  // Reports 3 of 10, then waits until it is stopped.
  test.use({ jobs: { workerPath: SLOW_WORKER, progressThrottleMs: 0 } });

  test('shows its progress and can be cancelled', tileJob, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    const streams = await recordStreams(page);
    const flow = screenFlow(page, 'Tile job, building then cancelled');
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Building tiles for frame_1/source.tif',
    );
    await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    await expect(page.getByRole('progressbar')).toHaveJSProperty('value', 0.3);
    const noScroll = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(noScroll, 'no sideways scroll').toBe(true);
    await flow.step('Building, 3 of 10 tiles');

    // Meanwhile, the Library shows the job's progress and links back to it.
    const library = await page.context().newPage();
    await library.goto(`${app.origin}/#/`);
    const row = library.getByRole('row', { name: /Frame 1/ });
    await expect(row).toContainText('Tiling: 30%');
    await screen(library, 'Library, an image being tiled');
    await row.getByRole('link', { name: 'Show progress' }).click();
    await expect(library.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    await library.close();

    await page.getByRole('button', { name: 'Cancel job' }).click();
    await expect(page.getByRole('heading', { name: 'Tiling stopped' })).toBeVisible();
    await flow.step('Cancelled');
    const jobs = await (await page.request.get(`${app.origin}/api/jobs`)).json();
    expect(jobs.running).toBeNull();
    expect(jobs.jobs[0].state).toBe('cancelled');
    const log = await streams();
    expect(log.named.filter((e) => e.state !== 'running')).toEqual([
      expect.objectContaining({ state: 'cancelled' }),
    ]);
    expect(log.closed).toBe(log.opened);
  });

  test(
    'a job lost to a server restart says so and can start over',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      const streams = await recordStreams(page);
      await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');

      // The new server has never heard of the job, so the page's stream gives up on it.
      await app.restart();
      await expect(page.getByRole('heading', { name: 'Tiling was interrupted' })).toBeVisible({
        timeout: 15_000,
      });
      await screen(page, 'Tile job, interrupted');
      const log = await streams();
      expect(
        log.named.filter((e) => e.state !== 'running'),
        'no final state arrived',
      ).toEqual([]);

      // Start over looks afresh: the source still has no cache, so a new job starts.
      await page.getByRole('button', { name: 'Start over' }).click();
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
      const jobs = await (await page.request.get(`${app.origin}/api/jobs`)).json();
      expect(jobs.running).toMatchObject({ kind: 'tile', params: { source } });
    },
  );

  test(
    'an open Library follows a job started and cancelled elsewhere',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/`);
      const row = page.getByRole('row', { name: /Frame 1/ });
      await expect(row).toContainText('Not tiled');

      const started = await page.request.post(`${app.origin}/api/jobs`, {
        data: { kind: 'tile', source },
      });
      expect(started.status()).toBe(202);
      const job = await started.json();
      // The Library checks again on a timer, so the job shows up within a few seconds.
      await expect(row).toContainText('Tiling: 30%', { timeout: 15_000 });
      await expect(row.getByRole('link', { name: 'Show progress' })).toBeVisible();

      expect((await page.request.delete(`${app.origin}/api/jobs/${job.id}`)).ok()).toBe(true);
      await expect(row).toContainText('Not tiled', { timeout: 15_000 });
      await expect(row.getByRole('link', { name: 'Open' })).toBeVisible();
    },
  );

  test(
    'a second image waits for the running job and links to it',
    tileJob,
    async ({ page, app }) => {
      const first = await app.addSource('frame_1', 600, 400);
      const second = await app.addSource('frame_2', 600, 400);
      const started = await page.request.post(`${app.origin}/api/jobs`, {
        data: { kind: 'tile', source: first },
      });
      expect(started.status()).toBe(202);

      await page.goto(`${app.origin}/#/tile/${encodeURIComponent(second)}`);
      await expect(page.getByRole('heading', { name: 'Another job is running' })).toBeVisible();
      await screen(page, 'Tile job, another job is running');
      await page.getByRole('link', { name: 'Show the running job' }).click();
      await expect(page).toHaveURL(new RegExp(`#/tile/${encodeURIComponent(first)}$`));
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    },
  );
});

test('a ready cache offers a tour instead of a rebuild', tileJob, async ({ page, app }) => {
  const source = await app.addSource('frame_1', 600, 400);
  await app.tile(source);
  await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
  await expect(page.getByRole('heading', { name: 'Tiles are ready' })).toBeVisible();
  await screen(page, 'Tile job, tiles are ready');
  await page.getByRole('button', { name: 'New tour' }).click();
  await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/);
});

test(
  'the side panel credits what tiling is built on and discloses AI use',
  tileJob,
  async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    await app.tile(source);
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
    const panel = page.getByRole('complementary', { name: 'How tiling works' });
    for (const name of ['OpenSeadragon', 'sharp', 'libvips', 'wallpapper', 'Roman first images']) {
      await expect(panel.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveAttribute(
        'target',
        '_blank',
      );
    }
    await expect(panel).toContainText('AI disclosure:');
    await expect(panel).toContainText('Claude');
  },
);
