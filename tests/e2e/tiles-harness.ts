/**
 * Shared by the tile e2e tests: tiles one generated source twice, with the old 256 px settings
 * and with today's, serves both from the app on a temporary workspace, and loads OpenSeadragon
 * into the page. `session` then drives one viewer through a fixed path and measures it.
 */
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { buildApp } from '../../src/server/app.ts';
import { TILE_SETTINGS, type TileSettings } from '../../src/shared/tiles/manifest.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';

const OSD_SCRIPT = createRequire(import.meta.url).resolve(
  'openseadragon/build/openseadragon/openseadragon.min.js',
);

/** The settings before 512 px tiles: what an existing cache may have been built with. */
export const OLD_SETTINGS: TileSettings = { ...TILE_SETTINGS, size: 256 };

export interface CacheInfo {
  status: string;
  reasons: string[];
  dzi: string;
}

/**
 * Builds both caches from a `width` × `height` noise image (noise so JPEG tiles have realistic
 * sizes; a smooth gradient compresses to almost nothing), starts the app and opens a page with
 * OpenSeadragon on its origin. Call `close` when done.
 */
export async function twoCaches(page: Page, width: number, height: number) {
  const dir = await mkdtemp(join(tmpdir(), 'wt-tiles-e2e-'));
  const workspace = resolveWorkspace({ WORKSPACE: dir });
  await ensureWorkspace(workspace);
  const app = buildApp({ workspace, port: 0, logger: false });
  const close = async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  };
  try {
    await sharp({
      create: {
        width,
        height,
        channels: 3,
        background: '#000',
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .tiff({ compression: 'deflate' })
      .toFile(join(workspace.sources, 'noise.tif'));
    // Two names for one image, one cache per settings.
    await symlink(join(workspace.sources, 'noise.tif'), join(workspace.sources, 'old.tif'));
    await buildTileCache({ workspace, sourcePath: 'sources/old.tif', settings: OLD_SETTINGS });
    await buildTileCache({ workspace, sourcePath: 'sources/noise.tif' });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const library = (await (await page.request.get(`${origin}/api/library`)).json()) as {
      sources: { path: string; cache: CacheInfo }[];
    };
    const cache = (path: string) => library.sources.find((s) => s.path === path)!.cache;

    /**
     * Runs one viewer session on a freshly loaded page. A new document starts with an empty
     * in-memory image cache: tiles drawn from that cache leave no entry in the page's resource
     * timing, so a second session in the same document would count too few requests. (The HTTP
     * cache may still answer with a 304, which is counted.)
     */
    const run = async (options: SessionOptions) => {
      // Same origin as the tiles, so the WebGL drawer may use them.
      await page.goto(`${origin}/api/health`);
      await page.setContent('<div id="v" style="position:fixed;inset:0;background:#000"></div>');
      await page.addScriptTag({ path: OSD_SCRIPT });
      return page.evaluate(session, options);
    };
    return { old: cache('sources/old.tif'), current: cache('sources/noise.tif'), run, close };
  } catch (err) {
    await close();
    throw err;
  }
}

export interface Session {
  failed: number;
  /** Tile requests to draw a fresh screen at 1:1 (a jump to an area not yet seen). */
  requestsPerScreen: number;
  screenMs: number;
  zoomMs: number;
  zoomRequests: number;
  pan: { frameMsP95: number; framesOver33ms: number; settleMs: number; requests: number };
}

export interface SessionOptions {
  dzi: string;
  /** First zoom (image zoom) on the way in; it doubles up to 1:1. 1 goes straight to 1:1. */
  startZoom: number;
  /** How far to jump for the fresh 1:1 screen, in screen widths (keep it on the image). */
  jumpScreens: number;
  /** Drag-like pan frames at 1:1 after the jump; 0 skips the pan. */
  panFrames: number;
  /** Longest wait for the view to finish loading, per step. */
  timeoutMs: number;
}

/** Runs in the page. Self-contained: Playwright serializes it. */
export async function session(options: SessionOptions): Promise<Session> {
  const { dzi, startZoom, jumpScreens, panFrames, timeoutMs } = options;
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
      if (performance.now() - t0 > timeoutMs)
        throw new Error(`not fully loaded after ${timeoutMs} ms`);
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
  for (let z = startZoom; z <= 1.0001; z *= 2) {
    v.viewport.panTo(centre, true);
    v.viewport.zoomTo(v.viewport.imageToViewportZoom(z), null, true);
    zoomMs += await loaded(v);
  }
  const zoomRequests = tiles(zoomStart);

  // A fresh screen at 1:1: jump left, to tiles not loaded yet. (The 1:1 step
  // above requests little: OpenSeadragon already fetched full-size tiles at the 1:2 step.)
  since = performance.now();
  v.viewport.panBy(
    v.viewport.deltaPointsFromPixels(new OSD.Point(-jumpScreens * innerWidth, 0)),
    true,
  );
  const screenMs = await loaded(v);
  const requestsPerScreen = tiles(since);

  const deltas: number[] = [];
  since = performance.now();
  let last = since;
  for (let i = 0; i < panFrames; i++) {
    v.viewport.panBy(v.viewport.deltaPointsFromPixels(new OSD.Point(40, 0)), true);
    await frame();
    const now = performance.now();
    deltas.push(now - last);
    last = now;
  }
  const settleMs = panFrames > 0 ? await loaded(v) : 0;
  deltas.sort((a, b) => a - b);
  const result: Session = {
    failed,
    requestsPerScreen,
    screenMs,
    zoomMs,
    zoomRequests,
    pan: {
      frameMsP95: deltas.length > 0 ? deltas[Math.floor(0.95 * (deltas.length - 1))]! : 0,
      framesOver33ms: deltas.filter((d) => d > 33.4).length,
      settleMs,
      requests: tiles(since),
    },
  };
  v.destroy();
  return result;
}
