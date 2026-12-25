/**
 * The Library (screen 2) and its first-run state (screen 1), against the real server on a
 * temporary workspace, including what it shows when requests fail or the server stops.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/app.ts';
import { failRequest } from './fixtures/requests.ts';
import { disconnected, expectCredits, nextCheck, reconnected, setHidden } from './fixtures/page.ts';
import { screen, screenFlow } from './fixtures/screen.ts';

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth > el.clientWidth;
  });
  expect(overflow, 'page scrolls sideways').toBe(false);
}

const library = { tag: '@library' };

test(
  'an empty workspace shows where to put images, then lists them',
  library,
  async ({ page, app }) => {
    const flow = screenFlow(page, 'Library, first run');
    await page.goto(`${app.origin}/#/`);
    const firstRun = page.getByRole('region', { name: 'Add your first image' });
    await expect(firstRun).toBeVisible();
    await expect(firstRun).toContainText(app.workspace.root);
    await expect(firstRun).toContainText('WORKSPACE=');
    await noOverflow(page);
    await flow.step('Empty workspace');

    await app.addSource('frame_1', 600, 400);
    await page.getByRole('button', { name: 'Check again' }).click();
    const row = page.getByRole('row', { name: /Frame 1/ });
    await expect(row).toContainText('600 × 400');
    await expect(row).toContainText('Not tiled');
    await expect(firstRun).toBeHidden();
    await flow.step('After adding an image and Check again');
  },
);

test(
  'an untiled image opens the tile job; a tiled one starts a tour',
  library,
  async ({ page, app }) => {
    const untiled = await app.addSource('frame_1', 600, 400);
    const tiled = await app.addSource('frame_2', 900, 500);
    await app.tile(tiled);
    await page.goto(`${app.origin}/#/`);

    const open = page.getByRole('row', { name: /Frame 1/ }).getByRole('link', { name: 'Open' });
    await expect(open).toHaveAttribute('href', `#/tile/${encodeURIComponent(untiled)}`);

    const row = page.getByRole('row', { name: /Frame 2/ });
    await expect(row).toContainText('Ready');
    await row.getByRole('button', { name: 'New tour' }).click();
    await expect(page).toHaveURL(/#\/tours\/frame-2-tour$/);

    const res = await page.request.get(`${app.origin}/api/tours/frame-2-tour`);
    const { tour } = await res.json();
    expect(tour).toMatchObject({
      name: 'Frame 2 tour',
      source: { path: tiled, width: 900, height: 500 },
      output: { width: 5120, height: 2880 },
      frames: [],
    });

    await page.goBack();
    const card = page.getByRole('link', { name: /Frame 2 tour/ });
    await expect(card).toContainText('No frames');
    await expect(card).toContainText('5120 × 2880');
    await noOverflow(page);
    await screen(page, 'Library, a tiled and an untiled image and a tour');
  },
);

test(
  'a source with a tour opens it; one without offers a new tour',
  library,
  async ({ page, app }) => {
    const withTour = await app.addSource('frame_1', 600, 400);
    const withoutTour = await app.addSource('frame_2', 900, 500);
    await app.tile(withTour);
    await app.tile(withoutTour);
    await page.goto(`${app.origin}/#/`);

    const first = page.getByRole('row', { name: /Frame 1/ });
    await first.getByRole('button', { name: 'New tour' }).click();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/);
    await page.goBack();

    const open = first.getByRole('link', { name: 'Open tour' });
    await expect(open).toHaveAttribute('href', '#/tours/frame-1-tour');
    await expect(first.getByRole('button', { name: 'New tour' })).toHaveCount(0);

    const second = page.getByRole('row', { name: /Frame 2/ });
    await expect(second.getByRole('button', { name: 'New tour' })).toBeVisible();
    await expect(second.getByRole('link', { name: 'Open tour' })).toHaveCount(0);
    await screen(page, 'Library, one image with a tour and one without');

    await open.click();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/);
    const { tours } = await (await page.request.get(`${app.origin}/api/tours`)).json();
    expect(tours).toHaveLength(1);
  },
);

test(
  'clearing a cache asks first, then the row offers tiling again',
  library,
  async ({ page, app }) => {
    const cleared = await app.addSource('frame_1', 900, 600);
    await app.tile(cleared);
    await app.tile(await app.addSource('frame_2', 600, 400));
    await page.goto(`${app.origin}/#/`);

    const first = page.getByRole('row', { name: /Frame 1/ });
    const second = page.getByRole('row', { name: /Frame 2/ });
    const usage = page.getByText(/in tile caches/);
    const size = async (row: typeof first) =>
      (await row.getByRole('cell').nth(2).innerText()).match(/· (.+)$/)![1]!;
    await expect(first).toContainText('Ready');
    await expect(second).toContainText('Ready');
    const firstSize = await size(first);
    const secondSize = await size(second);
    const usageBefore = await usage.innerText();

    // Cancel changes nothing.
    await first.getByRole('button', { name: 'Clear tiles' }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear the tiles for Frame 1?' });
    await expect(dialog).toContainText(firstSize);
    await screen(page, 'Library, clear tiles asks first');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(first).toContainText('Ready');

    await first.getByRole('button', { name: 'Clear tiles' }).click();
    await dialog.getByRole('button', { name: 'Clear tiles' }).click();
    await expect(dialog).toBeHidden();
    await expect(first).toContainText('Not tiled');
    await expect(first.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      `#/tile/${encodeURIComponent(cleared)}`,
    );
    await expect(first.getByRole('button', { name: 'Clear tiles' })).toHaveCount(0);
    await expect(second).toContainText('Ready');
    await expect(usage).not.toHaveText(usageBefore);
    await expect(usage).toContainText(`${secondSize} in tile caches`);
    await noOverflow(page);
  },
);

test(
  'an open Library notices images added and tile caches removed, without a reload',
  library,
  async ({ page, app }) => {
    const first = await app.addSource('frame_1', 600, 400);
    await app.tile(first);
    await page.clock.install();
    await page.goto(`${app.origin}/#/`);
    const row1 = page.getByRole('row', { name: /Frame 1/ });
    await expect(row1).toContainText('Ready');
    const newTour = row1.getByRole('button', { name: 'New tour' });
    await newTour.focus();

    // The Library checks again on a timer; moving the page's clock on runs that check now.
    await app.addSource('frame_2', 600, 400);
    await nextCheck(page);
    await expect(page.getByRole('row', { name: /Frame 2/ })).toContainText('Not tiled');
    await expect(newTour, 'focus stays on the same control after a redraw').toBeFocused();

    for (const cache of await readdir(app.workspace.tiles)) {
      await rm(join(app.workspace.tiles, cache), { recursive: true });
    }
    await nextCheck(page);
    await expect(row1).toContainText('Not tiled');
    await expect(row1.getByRole('link', { name: 'Open' })).toBeVisible();
  },
);

test('a broken tour file is listed but not opened', library, async ({ page, app }) => {
  await mkdir(join(app.workspace.tours, 'broken'), { recursive: true });
  await writeFile(join(app.workspace.tours, 'broken', 'tour.json'), '{ "name": 1 }');
  await page.goto(`${app.origin}/#/`);
  const tours = page.getByRole('region', { name: 'Tours' });
  await expect(tours).toContainText("doesn't match the schema");
  await expect(tours.getByRole('link')).toHaveCount(0);
});

// Failed requests (tests/e2e/fixtures/requests.ts) and a stopped server (the app fixture).
test.describe('when requests fail or the server stops', () => {
  test('says when it did not load, and Check again loads it', library, async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await failRequest(page, 'GET', '/api/library', { status: 500 }, { times: 1 });
    await page.goto(`${app.origin}/#/`);

    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toBeVisible();
    await screen(page, "Library, didn't load");
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByRole('row', { name: /Frame 1/ })).toContainText('Not tiled');
  });

  test('says when the answer was not JSON, without quoting it', library, async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await failRequest(
      page,
      'GET',
      '/api/library',
      { status: 502, text: '<html><body>Bad gateway</body></html>' },
      { times: 1 },
    );
    await page.goto(`${app.origin}/#/`);

    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toContainText('(HTTP 502)');
    await expect(main).not.toContainText('<html>');
    await expect(main).not.toContainText('JSON');
  });

  test('keeps what it shows while checking again fails', library, async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await page.clock.install();
    await page.goto(`${app.origin}/#/`);
    const row = page.getByRole('row', { name: /Frame 1/ });
    await expect(row).toContainText('Not tiled');

    const failing = await failRequest(page, 'GET', '/api/library', { abort: true });
    await app.addSource('frame_2', 600, 400);
    await expect
      .poll(async () => {
        await nextCheck(page);
        return failing.hits();
      })
      .toBeGreaterThanOrEqual(2);
    await expect(row).toContainText('Not tiled');
    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toHaveCount(0);

    // Once requests get through again, the next check shows the new image.
    await failing.release();
    const frame2 = page.getByRole('row', { name: /Frame 2/ });
    await expect
      .poll(async () => {
        await nextCheck(page);
        return frame2.count();
      })
      .toBe(1);
  });

  test(
    'keeps showing its last state while the server is stopped',
    library,
    async ({ page, app }) => {
      await app.addSource('frame_1', 600, 400);
      await page.clock.install();
      await page.goto(`${app.origin}/#/`);
      const row = page.getByRole('row', { name: /Frame 1/ });
      await expect(row).toContainText('Not tiled');

      let refused = 0;
      page.on('requestfailed', (req) => {
        if (new URL(req.url()).pathname === '/api/library') refused++;
      });
      await app.stop();
      await expect
        .poll(async () => {
          await nextCheck(page);
          return refused;
        })
        .toBeGreaterThanOrEqual(2);
      await expect(row).toContainText('Not tiled');

      await app.addSource('frame_2', 600, 400);
      await app.start();
      // A check may still be waiting on the stopped server, so keep moving the clock on.
      const frame2 = page.getByRole('row', { name: /Frame 2/ });
      await expect
        .poll(async () => {
          await nextCheck(page);
          return frame2.count();
        })
        .toBe(1);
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
    await page.clock.install();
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
    await expect
      .poll(async () => {
        await nextCheck(page);
        return checks;
      })
      .toBeGreaterThanOrEqual(2);
    await expect(page.getByRole('row', { name: /Frame 2/ })).toHaveCount(0);
    await expect(newTour).toBeDisabled();

    await held.release();
    await expect(page).toHaveURL(/#\/tours\/frame-1-tour$/);
  });
});
test(
  'out-of-date caches say so: one still starts a tour, the other links to a rebuild',
  library,
  async ({ page, app }) => {
    const stale = await app.addSource('frame_1', 600, 400);
    const changed = await app.addSource('frame_2', 600, 400);
    await app.tile(stale, { as: 'stale' });
    await app.tile(changed, { as: 'source-changed' });
    await page.goto(`${app.origin}/#/`);

    const row1 = page.getByRole('row', { name: /Frame 1/ });
    await expect(row1).toContainText('Out of date');
    await expect(row1.getByRole('button', { name: 'New tour' })).toBeVisible();
    const row2 = page.getByRole('row', { name: /Frame 2/ });
    await expect(row2).toContainText('Source changed: rebuild needed');
    await expect(row2.getByRole('link', { name: 'Rebuild tiles' })).toHaveAttribute(
      'href',
      `#/tile/${encodeURIComponent(changed)}`,
    );
    await noOverflow(page);
    await screen(page, 'Library, caches out of date');
  },
);

test('an image that cannot be read is listed without an action', library, async ({ page, app }) => {
  await app.addUnreadableSource('frame_1');
  await page.goto(`${app.origin}/#/`);
  const row = page.getByRole('row', { name: /Frame 1/ });
  await expect(row).toContainText("Can't read this image");
  await expect(row.getByRole('link')).toHaveCount(0);
  await expect(row.getByRole('button')).toHaveCount(0);
  await screen(page, "Library, an image it can't read");
});

test(
  'a hidden tab stops checking the workspace, and checks again when shown',
  library,
  async ({ page, app }) => {
    await app.addSource('frame_1', 600, 400);
    await page.clock.install();
    await page.goto(`${app.origin}/#/`);
    await expect(page.getByRole('row', { name: /Frame 1/ })).toContainText('Not tiled');

    await setHidden(page, true);
    let checks = 0;
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/library') checks++;
    });
    await app.addSource('frame_2', 600, 400);
    await page.clock.runFor('01:00');
    expect(checks, 'no checks while hidden').toBe(0);
    await expect(page.getByRole('row', { name: /Frame 2/ })).toHaveCount(0);

    // Shown again, it checks at once, without waiting for its timer.
    await setHidden(page, false);
    await expect(page.getByRole('row', { name: /Frame 2/ })).toContainText('Not tiled');
  },
);

test('a check under way when the tab is hidden is the last one', library, async ({ page, app }) => {
  await app.addSource('frame_1', 600, 400);
  await page.clock.install();
  await page.goto(`${app.origin}/#/`);
  await expect(page.getByRole('row', { name: /Frame 1/ })).toContainText('Not tiled');

  const held = await failRequest(page, 'GET', '/api/library', { hold: true }, { times: 1 });
  await expect
    .poll(async () => {
      await nextCheck(page);
      return held.hits();
    })
    .toBe(1);
  await setHidden(page, true);
  // The held check goes on to the server once released, so it finds this image.
  await app.addSource('frame_2', 600, 400);
  await held.release();
  await expect(page.getByRole('row', { name: /Frame 2/ })).toContainText('Not tiled');
  let checks = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/library') checks++;
  });
  await page.clock.runFor('01:00');
  expect(checks, 'no checks after the one under way').toBe(0);
});

test(
  'credits what the app is built on, on a first run, with images, and when loading fails',
  library,
  async ({ page, app }) => {
    await page.clock.install();
    await page.goto(`${app.origin}/#/`);
    const credits = page.getByRole('contentinfo').getByRole('region', { name: 'Built on' });
    await expect(page.getByRole('region', { name: 'Add your first image' })).toBeVisible();
    await expectCredits(credits);

    // The lists redraw when an image is added; a credit being read keeps its focus.
    const link = credits.getByRole('link', { name: /^libvips/ });
    await link.focus();
    await app.addSource('frame_1', 600, 400);
    const row = page.getByRole('row', { name: /Frame 1/ });
    await expect
      .poll(async () => {
        await nextCheck(page);
        return row.count();
      })
      .toBe(1);
    await expect(link).toBeFocused();
    await link.blur();
    await credits.scrollIntoViewIfNeeded();
    await noOverflow(page);
    await screen(page, 'Library, what the app is built on');

    const failing = await failRequest(page, 'GET', '/api/library', { abort: true });
    await page.reload();
    await expect(page.getByRole('heading', { name: "The Library didn't load" })).toBeVisible();
    await expectCredits(credits);
    await failing.release();
  },
);

test.describe('the server stops while the Library is open', () => {
  test.use({ disconnectTimeoutMs: 1000 });

  test(
    'reconnects when every answer is slow, as on a busy computer',
    library,
    async ({ page, app }) => {
      await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/`);
      await expect(page.getByRole('row', { name: /Frame 1/ })).toBeVisible();
      await app.stop();
      await expect(disconnected(page)).toBeVisible();

      // Slower than half the timeout, when the page starts to doubt the server is there.
      await page.route('**/api/health', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        await route.continue().catch(() => {});
      });
      await app.start();
      await expect(reconnected(page)).toBeVisible();
    },
  );

  test(
    'says it is disconnected and trying again, then catches up without a reload',
    library,
    async ({ page, app }) => {
      await app.addSource('frame_1', 600, 400);
      await page.goto(`${app.origin}/#/`);
      const row = (n: number) => page.getByRole('row', { name: new RegExp(`Frame ${n}`) });
      await expect(row(1)).toBeVisible();
      await page.evaluate(() => Object.assign(window, { sameLoad: true }));

      await app.stop();
      const notice = disconnected(page);
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(new URL(app.origin).host);
      await expect(notice).toContainText('Trying to reconnect…');
      await expect(notice).toContainText('Keep this page open');
      await expect(row(1)).toBeVisible();
      await screen(page, 'Library, disconnected from the server');
      // Trying by hand while it is still stopped says so, and leaves the notice up.
      await notice.getByRole('button', { name: 'Try now' }).click();
      await expect(notice.getByRole('button', { name: 'Trying…' })).toBeDisabled();
      await expect(notice.getByRole('button', { name: 'Try now' })).toBeEnabled();
      await expect(notice).toBeVisible();

      await app.addSource('frame_2', 600, 400);
      await app.start();
      await expect(reconnected(page)).toBeVisible();
      await expect(notice).toHaveCount(0);
      await expect(row(2)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await page.evaluate(() => 'sameLoad' in window)).toBe(true);
    },
  );
});
