/**
 * Tile caches in a real viewer, on every PR. One small generated source is tiled with the old
 * 256 px settings and with today's, and each cache is opened in OpenSeadragon, taken straight
 * to 1:1 and moved to a fresh screen. It checks:
 * - the app reports the old cache stale and today's ready, and serves both;
 * - both draw completely, with no failed tiles: a stale cache still works;
 * - today's tiles need well under half the requests per screen. That follows from tile area,
 *   not machine speed, so it holds on any runner.
 * Timing is left to tile-perf.spec.ts, which runs only when tile settings or the viewer change.
 */
import { expect, test } from '@playwright/test';
import { session, twoCaches } from './tiles-harness.ts';

// A few screens wide at 1:1, small enough to tile in a second or two.
const W = 6_000;
const H = 3_000;

test('caches built with old and current tile settings both render, current with far fewer requests', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const caches = await twoCaches(page, W, H);
  try {
    expect(caches.old).toMatchObject({ status: 'stale', reasons: ['settings'] });
    expect(caches.current).toMatchObject({ status: 'ready', reasons: [] });

    const run = (dzi: string) =>
      page.evaluate(session, {
        dzi,
        startZoom: 1,
        jumpScreens: 1,
        panFrames: 0,
        timeoutMs: 60_000,
      });
    const old = await run(caches.old.dzi);
    const current = await run(caches.current.dzi);

    expect(old.failed).toBe(0);
    expect(current.failed).toBe(0);
    expect(current.requestsPerScreen).toBeGreaterThan(0);
    expect(current.requestsPerScreen).toBeLessThan(old.requestsPerScreen * 0.5);
    expect(current.zoomRequests).toBeLessThan(old.zoomRequests * 0.5);
  } finally {
    await caches.close();
  }
});
