/**
 * Tile settings in a real viewer. The same generated source is tiled with the old 256 px
 * settings and with today's (512 px), served by the app, and driven through OpenSeadragon along
 * one scripted path: open, zoom in by doubling to 1:1, pan across at 1:1 like a drag.
 *
 * It asserts the shape of the result rather than timings, so it holds on any machine:
 * - a cache built with other settings is reported stale and still renders fully;
 * - 512 px tiles need well under half the requests per screen;
 * - 512 px tiles load the zoom steps clearly faster.
 * The measured numbers are attached to the report (tile-perf.json) to compare over time.
 *
 * Why 512 px: see TILE_SETTINGS in src/shared/tiles/manifest.ts.
 */
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { buildApp } from '../../src/server/app.ts';
import { TILE_SETTINGS, type TileSettings } from '../../src/shared/tiles/manifest.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';

const OSD_SCRIPT = createRequire(import.meta.url).resolve(
  'openseadragon/build/openseadragon/openseadragon.min.js',
);

/** Big enough for several zoom levels at 1:1, small enough to tile in seconds on CI. */
const W = 12_000;
const H = 9_000;

const OLD: TileSettings = { ...TILE_SETTINGS, size: 256 };
const RUNS = 2;

interface Session {
  failed: number;
  /** Tile requests to draw a fresh screen at 1:1 (a jump to an area not yet seen). */
  requestsPerScreen: number;
  screenMs: number;
  zoomMs: number;
  zoomRequests: number;
  pan: { frameMsP95: number; framesOver33ms: number; settleMs: number; requests: number };
}

/** Runs in the page. Self-contained: Playwright serializes it. */
async function session(dzi: string): Promise<Session> {
  // OpenSeadragon has no types here; it's loaded into the page with a script tag.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Any = any;
  type Viewer = {
    viewport: Any;
    world: { getItemAt(i: number): { getFullyLoaded(): boolean } | undefined };
    addHandler(e: string, f: () => void): void;
    addOnceHandler(e: string, f: () => void): void;
    destroy(): void;
  };
  const OSD = (window as unknown as { OpenSeadragon: Any }).OpenSeadragon;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const loaded = async (v: Viewer) => {
    const t0 = performance.now();
    for (;;) {
      await frame();
      if (v.world.getItemAt(0)?.getFullyLoaded()) return performance.now() - t0;
      if (performance.now() - t0 > 60_000) throw new Error('not fully loaded after 60 s');
    }
  };
  const tiles = (since: number) =>
    performance
      .getEntriesByType('resource')
      .filter((r) => r.name.includes('/image_files/') && r.startTime >= since).length;

  performance.clearResourceTimings();
  performance.setResourceTimingBufferSize(100_000);
  document.getElementById('v')!.innerHTML = '';
  const v: Viewer = OSD({
    id: 'v',
    tileSources: dzi,
    showNavigationControl: false,
  });
  let failed = 0;
  v.addHandler('tile-load-failed', () => failed++);
  await new Promise<void>((r) => v.addOnceHandler('open', () => r()));
  await loaded(v);

  const centre = v.viewport.getHomeBounds().getCenter();
  let zoomMs = 0;
  let since = performance.now();
  const zoomStart = since;
  for (let z = 1 / 16; z <= 1.0001; z *= 2) {
    v.viewport.panTo(centre, true);
    v.viewport.zoomTo(v.viewport.imageToViewportZoom(z), null, true);
    zoomMs += await loaded(v);
  }
  const zoomRequests = tiles(zoomStart);

  // A fresh screen at 1:1: jump two screen widths left, to tiles not loaded yet. (The 1:1 step
  // above requests little: OpenSeadragon already fetched full-size tiles at the 1:2 step.)
  since = performance.now();
  v.viewport.panBy(v.viewport.deltaPointsFromPixels(new OSD.Point(-2 * innerWidth, 0)), true);
  const screenMs = await loaded(v);
  const requestsPerScreen = tiles(since);

  const deltas: number[] = [];
  since = performance.now();
  let last = since;
  for (let i = 0; i < 120; i++) {
    v.viewport.panBy(v.viewport.deltaPointsFromPixels(new OSD.Point(40, 0)), true);
    await frame();
    const now = performance.now();
    deltas.push(now - last);
    last = now;
  }
  const settleMs = await loaded(v);
  deltas.sort((a, b) => a - b);
  const result: Session = {
    failed,
    requestsPerScreen,
    screenMs,
    zoomMs,
    zoomRequests,
    pan: {
      frameMsP95: deltas[Math.floor(0.95 * (deltas.length - 1))]!,
      framesOver33ms: deltas.filter((d) => d > 33.4).length,
      settleMs,
      requests: tiles(since),
    },
  };
  v.destroy();
  return result;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!;

test('512 px tiles load a screen with far fewer requests and faster than 256 px', async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  const dir = await mkdtemp(join(tmpdir(), 'wt-tile-perf-'));
  const workspace = resolveWorkspace({ WORKSPACE: dir });
  await ensureWorkspace(workspace);
  const app = buildApp({ workspace, port: 0, logger: false });
  try {
    // Noise, so JPEG tiles have realistic sizes and decode cost (a smooth gradient compresses
    // to almost nothing).
    await sharp({
      create: {
        width: W,
        height: H,
        channels: 3,
        background: '#000',
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .tiff({ compression: 'deflate' })
      .toFile(join(workspace.sources, 'noise.tif'));
    // Two names for one image, one cache per settings.
    await symlink(join(workspace.sources, 'noise.tif'), join(workspace.sources, 'old.tif'));
    await buildTileCache({ workspace, sourcePath: 'sources/old.tif', settings: OLD });
    await buildTileCache({ workspace, sourcePath: 'sources/noise.tif' });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    // The app reports the cache built with old settings as stale, and still serves it.
    const library = await (await page.request.get(`${origin}/api/library`)).json();
    const cache = (path: string) =>
      library.sources.find((s: { path: string }) => s.path === path).cache;
    expect(cache('sources/old.tif')).toMatchObject({ status: 'stale', reasons: ['settings'] });
    expect(cache('sources/noise.tif')).toMatchObject({ status: 'ready', reasons: [] });

    // Same origin as the tiles, so the WebGL drawer may use them.
    await page.goto(`${origin}/api/health`);
    await page.setContent('<div id="v" style="position:fixed;inset:0;background:#000"></div>');
    await page.addScriptTag({ path: OSD_SCRIPT });

    const runs: Record<'old' | 'current', Session[]> = { old: [], current: [] };
    for (let i = 0; i < RUNS; i++) {
      // Alternate, so neither always runs first.
      for (const which of i % 2 === 0
        ? (['old', 'current'] as const)
        : (['current', 'old'] as const)) {
        const dzi = which === 'old' ? cache('sources/old.tif').dzi : cache('sources/noise.tif').dzi;
        runs[which].push(await page.evaluate(session, dzi));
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
      old: { settings: OLD, ...summary(runs.old) },
      current: { settings: TILE_SETTINGS, ...summary(runs.current) },
      runs,
    };
    await testInfo.attach('tile-perf.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json',
    });
    console.log(JSON.stringify({ old: result.old, current: result.current }));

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
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
