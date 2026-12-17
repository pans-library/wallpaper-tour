/**
 * Tile settings, timed: 256 px against today's tiles on a 12000 × 9000 source in OpenSeadragon,
 * along one path (open, zoom in by doubling to 1:1, a fresh 1:1 screen, a drag-like pan), two
 * runs each. It checks that today's settings need far fewer requests and load clearly faster,
 * and attaches the numbers (tile-perf.json) for comparing settings or machines.
 *
 * Slow (minutes on CI runners), so it isn't part of `npm run e2e`. Run `npm run e2e:tile-perf` on
 * a laptop when changing tile settings or updating OpenSeadragon or sharp: CI draws in software,
 * so only a laptop gives realistic load times and pan smoothness. CI runs it weekly, by hand, and
 * on PRs that change the tile settings (manifest.ts) or the lock file, as a guard that the
 * 512 px decision still holds (.github/workflows/tile-perf.yml). tile-render.spec.ts covers
 * rendering on every PR.
 *
 * Why 512 px: see TILE_SETTINGS in src/shared/tiles/manifest.ts.
 */
import { expect, test } from '@playwright/test';
import { TILE_SETTINGS } from '../../src/shared/tiles/manifest.ts';
import { OLD_SETTINGS, twoCaches, type Session } from './tiles-harness.ts';

const W = 12_000;
const H = 9_000;
const RUNS = 2;

/** The middle value; with an even count, the mean of the middle two. */
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length / 2;
  return s.length % 2 === 1 ? s[Math.floor(mid)]! : (s[mid - 1]! + s[mid]!) / 2;
};

test('512 px tiles load a screen with far fewer requests and faster than 256 px', async ({
  page,
}, testInfo) => {
  // CI runners draw in software and are several times slower than a laptop.
  test.setTimeout(30 * 60_000);
  const caches = await twoCaches(page, W, H);
  try {
    expect(caches.old).toMatchObject({ status: 'stale', reasons: ['settings'] });
    expect(caches.current).toMatchObject({ status: 'ready', reasons: [] });

    const runs: Record<'old' | 'current', Session[]> = { old: [], current: [] };
    for (let i = 0; i < RUNS; i++) {
      // Alternate, so neither always runs first.
      for (const which of i % 2 === 0
        ? (['old', 'current'] as const)
        : (['current', 'old'] as const)) {
        runs[which].push(
          await caches.run({
            dzi: caches[which].dzi,
            startZoom: 1 / 16,
            jumpScreens: 2,
            panFrames: 120,
            timeoutMs: 5 * 60_000,
          }),
        );
      }
    }
    const summary = (xs: Session[]) => ({
      failed: Math.max(...xs.map((x) => x.failed)),
      requestsPerScreen: median(xs.map((x) => x.requestsPerScreen)),
      screenMs: Math.round(median(xs.map((x) => x.screenMs))),
      zoomRequests: median(xs.map((x) => x.zoomRequests)),
      zoomMs: Math.round(median(xs.map((x) => x.zoomMs))),
      panFrameMsP95: Math.round(median(xs.map((x) => x.pan.frameMsP95)) * 10) / 10,
      panFramesOver33ms: median(xs.map((x) => x.pan.framesOver33ms)),
      panSettleMs: Math.round(median(xs.map((x) => x.pan.settleMs))),
    });
    const result = {
      viewport: page.viewportSize(),
      source: [W, H],
      old: { settings: OLD_SETTINGS, ...summary(runs.old) },
      current: { settings: TILE_SETTINGS, ...summary(runs.current) },
      runs,
    };
    await testInfo.attach('tile-perf.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json',
    });
    console.log(JSON.stringify({ old: result.old, current: result.current }));

    // Every run must have counted its requests: zero means the measurement failed (for example
    // tiles drawn from a cache the resource timing doesn't see), not that tiles were free.
    for (const run of [...runs.old, ...runs.current]) {
      expect(run.requestsPerScreen).toBeGreaterThan(0);
      expect(run.zoomRequests).toBeGreaterThan(0);
    }
    // Both render completely: a stale cache is still usable.
    expect(result.old.failed).toBe(0);
    expect(result.current.failed).toBe(0);
    // Geometry: four times the pixels per tile, so about a quarter of the requests per screen
    // (edges round up). Well under half is the reliable part.
    expect(result.current.requestsPerScreen).toBeGreaterThan(0);
    expect(result.current.requestsPerScreen).toBeLessThan(result.old.requestsPerScreen * 0.5);
    expect(result.current.zoomRequests).toBeLessThan(result.old.zoomRequests * 0.5);
    // Fewer requests show up as faster loading. Locally about 0.3 of the time; the margin keeps
    // it steady on slower or busier machines. Pan frame times are reported, not compared:
    // headless Chrome throttles animation frames, so they say nothing about the tiles.
    expect(result.current.zoomMs).toBeLessThan(result.old.zoomMs * 0.75);
  } finally {
    await caches.close();
  }
});
