/**
 * What the Library and the tile job show when a request fails, the server is stopped, or a job
 * fails, and that each way on (Check again, Try again, a second Cancel) works.
 *
 * Requests are failed with tests/e2e/fixtures/requests.ts; the server is stopped and started
 * with the app fixture; a failing job uses the stand-in worker in tests/fixtures/workers/fail.ts.
 */
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures/app.ts';
import { failRequest } from './fixtures/requests.ts';
import { screen } from './fixtures/screen.ts';

const SLOW_WORKER = fileURLToPath(new URL('../fixtures/workers/slow.ts', import.meta.url));
const FAIL_WORKER = fileURLToPath(new URL('../fixtures/workers/fail.ts', import.meta.url));

const library = { tag: '@library' };
const tileJob = { tag: '@tile-job' };

test.describe('the Library', () => {
  test('says when it did not load, and Check again loads it', library, async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await failRequest(page, 'GET', '/api/library', { status: 500 }, { times: 1 });
    await page.goto(`${app.origin}/#/`);

    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toBeVisible();
    await screen(page, "Library, didn't load");
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByRole('row', { name: /Frame 1/ })).toContainText('Not tiled');
  });

  test('keeps what it shows while checking again fails', library, async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await page.goto(`${app.origin}/#/`);
    const row = page.getByRole('row', { name: /Frame 1/ });
    await expect(row).toContainText('Not tiled');

    const failing = await failRequest(page, 'GET', '/api/library', { abort: true });
    await app.addSource('frame_2', 600, 400);
    await expect.poll(() => failing.hits(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await expect(row).toContainText('Not tiled');
    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toHaveCount(0);

    // Once requests get through again, the next check shows the new image.
    await failing.release();
    await expect(page.getByRole('row', { name: /Frame 2/ })).toBeVisible({ timeout: 15_000 });
  });

  test(
    'keeps showing its last state while the server is stopped',
    library,
    async ({ page, app }) => {
      await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/`);
      const row = page.getByRole('row', { name: /Frame 1/ });
      await expect(row).toContainText('Not tiled');

      let refused = 0;
      page.on('requestfailed', (req) => {
        if (new URL(req.url()).pathname === '/api/library') refused++;
      });
      await app.stop();
      await expect.poll(() => refused, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
      await expect(row).toContainText('Not tiled');

      await app.addSource('frame_2', 600, 400);
      await app.start();
      await expect(page.getByRole('row', { name: /Frame 2/ })).toBeVisible({ timeout: 15_000 });
    },
  );

  test('says when a tour could not be created', library, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    await app.tile(source);
    await failRequest(page, 'POST', '/api/tours', { status: 500 }, { times: 1 });
    await page.goto(`${app.origin}/#/`);

    const newTour = page.getByRole('button', { name: 'New tour' });
    await newTour.click();
    await expect(page.getByRole('alert')).toContainText("Couldn't create the tour");
    await expect(newTour).toBeEnabled();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('does not redraw while a New tour request is in flight', library, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    await app.tile(source);
    await page.goto(`${app.origin}/#/`);
    const held = await failRequest(page, 'POST', '/api/tours', { hold: true });
    const newTour = page.getByRole('button', { name: 'New tour' });
    await newTour.click();
    await expect(newTour).toBeDisabled();

    // Something changes, and the Library checks again more than once, but holds the redraw.
    let checks = 0;
    page.on('requestfinished', (req) => {
      if (new URL(req.url()).pathname === '/api/library') checks++;
    });
    await app.addSource('frame_2', 600, 400);
    await expect.poll(() => checks, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole('row', { name: /Frame 2/ })).toHaveCount(0);
    await expect(newTour).toBeDisabled();

    await held.release();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/);
  });
});

test.describe('the tile job, with a job that waits', () => {
  // Reports 3 of 10, then waits until it is stopped.
  test.use({ jobs: { workerPath: SLOW_WORKER, progressThrottleMs: 0 } });

  test(
    'says when it could not load, and Try again starts the job',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      await failRequest(page, 'GET', '/api/jobs', { status: 500 }, { times: 1 });
      await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);

      await expect(page.getByRole('heading', { name: "Tiling didn't finish" })).toBeVisible();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    },
  );

  test(
    'says when the job could not start, and Try again starts it',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      await failRequest(page, 'POST', '/api/jobs', { status: 500 }, { times: 1 });
      await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);

      await expect(page.getByRole('heading', { name: "Tiling didn't finish" })).toBeVisible();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    },
  );

  test('looks again when another job started first', tileJob, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    // The first start is refused as if another tab had just started a job; the page then
    // looks again, finds nothing running, and starts its own.
    const refused = await failRequest(
      page,
      'POST',
      '/api/jobs',
      { status: 409, body: { error: 'busy' } },
      { times: 1 },
    );
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
    await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
    expect(refused.hits()).toBe(1);
  });

  test('lets Cancel be tried again when it fails', tileJob, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
    await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');

    await failRequest(page, 'DELETE', /^\/api\/jobs\/[^/]+$/, { status: 500 }, { times: 1 });
    const cancel = page.getByRole('button', { name: 'Cancel job' });
    await cancel.click();
    await expect(cancel).toBeEnabled();
    await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');

    await cancel.click();
    await expect(page.getByRole('heading', { name: 'Tiling stopped' })).toBeVisible();
  });

  test(
    'says when the server is stopped before it loads, and Try again works once it is back',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/`);
      const open = page.getByRole('row', { name: /Frame 1/ }).getByRole('link', { name: 'Open' });
      await expect(open).toBeVisible();

      // The page is already loaded; only its requests to the server go unanswered.
      await app.stop();
      await open.click();
      await expect(page.getByRole('heading', { name: "Tiling didn't finish" })).toBeVisible();

      await app.start();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByTestId('tile-progress')).toHaveText('30% · 3 of 10 tiles');
      const jobs = await (await page.request.get(`${app.origin}/api/jobs`)).json();
      expect(jobs.running).toMatchObject({ kind: 'tile', params: { source } });
    },
  );
});

test.describe('the tile job, with a job that fails', () => {
  // Reports 4 of 10, then fails with "Stand-in worker failure".
  test.use({ jobs: { workerPath: FAIL_WORKER, progressThrottleMs: 0 } });

  test(
    'says why tiling did not finish, and the Library offers it again',
    tileJob,
    async ({ page, app }) => {
      const source = await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);

      await expect(page.getByRole('heading', { name: "Tiling didn't finish" })).toBeVisible();
      await expect(page.getByRole('main')).toContainText('Stand-in worker failure');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await screen(page, "Tile job, didn't finish");
      const jobs = await (await page.request.get(`${app.origin}/api/jobs`)).json();
      expect(jobs.running).toBeNull();
      expect(jobs.jobs[0]).toMatchObject({ state: 'failed', error: { code: 'failed' } });

      await page.getByRole('main').getByRole('link', { name: 'Back to Library' }).click();
      const row = page.getByRole('row', { name: /Frame 1/ });
      await expect(row).toContainText('Not tiled');
      await expect(row.getByRole('link', { name: 'Open' })).toBeVisible();
    },
  );

  test('try again starts a new job', tileJob, async ({ page, app }) => {
    const source = await app.addSource('frame_1', 600, 400);
    await page.goto(`${app.origin}/#/tile/${encodeURIComponent(source)}`);
    await expect(page.getByRole('heading', { name: "Tiling didn't finish" })).toBeVisible();

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(async () => (await (await page.request.get(`${app.origin}/api/jobs`)).json()).jobs)
      .toHaveLength(2);
  });
});
