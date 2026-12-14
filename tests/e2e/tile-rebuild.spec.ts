/**
 * A tile cache rebuilt while the viewer is open. The cache is built from the gradient source and
 * opened in OpenSeadragon; then it is rebuilt from the inverted gradient (same size, so the same
 * cache folder and tile URLs) while the viewer pans across tiles it hasn't loaded yet. It checks:
 * - the server answered tile requests while the rebuild ran, and none of them, before or after
 *   the swap, failed: the tiler writes to a temporary folder and swaps it in at the end, so the
 *   old tiles are served until then;
 * - a later page in the same browser draws the new tiles, not the old ones in its HTTP cache.
 *   Tiles carry an ETag and are revalidated (the 304s before the rebuild show the cache is in
 *   use), so the rebuilt files, with new ETags, replace them.
 * Colours are sampled from screenshots at 1:1, within TOLERANCE, away from the image's edges.
 */
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { buildApp } from '../../src/server/app.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';
import { closeTo, expectedColour, makeSourceImage, TOLERANCE } from '../helpers/source-image.ts';

const OSD_SCRIPT = createRequire(import.meta.url).resolve(
  'openseadragon/build/openseadragon/openseadragon.min.js',
);

// Several screens at 1:1 in the 1280 × 800 window, so there's always a tile not loaded yet,
// and still quick to generate and tile.
const W = 4_000;
const H = 3_000;
/** The image point shown at the window's centre when colours are sampled. */
const CENTRE = { x: 2_000, y: 1_500 };
const SOURCE = 'sources/source.tif';
const TIMEOUT_MS = 20_000;

/**
 * Runs in the page: opens a viewer on `dzi` and leaves controls for it on `window.wt`. `show`
 * moves to an image point at 1:1 and waits until it's fully drawn; `pan` keeps moving across
 * the image at 1:1, a step per frame, until `stop`, which waits for the view to finish loading.
 * `failed` counts tiles that didn't load.
 */
async function install({ dzi, timeoutMs }: { dzi: string; timeoutMs: number }) {
  // OpenSeadragon has no types here; it's loaded into the page with a script tag.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Any = any;
  const OSD = (window as unknown as { OpenSeadragon: Any }).OpenSeadragon;
  const v = OSD({ id: 'v', tileSources: dzi, showNavigationControl: false });
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const wt = {
    failed: 0,
    panning: false,
    async loaded() {
      const t0 = performance.now();
      for (;;) {
        await frame();
        if (v.world.getItemAt(0)?.getFullyLoaded()) return;
        if (performance.now() - t0 > timeoutMs)
          throw new Error(`not fully loaded after ${timeoutMs} ms`);
      }
    },
    async show(x: number, y: number) {
      v.viewport.zoomTo(v.viewport.imageToViewportZoom(1), null, true);
      v.viewport.panTo(v.viewport.imageToViewportCoordinates(x, y), true);
      await wt.loaded();
    },
    /** Rows across the image, left to right and back, at 1:1. Doesn't wait for tiles. */
    pan() {
      wt.panning = true;
      const { x: w, y: h } = v.world.getItemAt(0).getContentSize();
      void (async () => {
        for (let i = 0; wt.panning; i++) {
          const row = Math.floor(i / 40) % 5;
          const t = (i % 40) / 39;
          const x = w * (row % 2 === 0 ? t : 1 - t);
          v.viewport.panTo(v.viewport.imageToViewportCoordinates(x, h * (0.1 + 0.2 * row)), true);
          await frame();
        }
      })();
    },
    async stop() {
      wt.panning = false;
      await wt.loaded();
      return wt.failed;
    },
  };
  v.addHandler('tile-load-failed', () => wt.failed++);
  await new Promise<void>((r) => v.addOnceHandler('open', () => r()));
  window.wt = wt;
}
interface Wt {
  failed: number;
  show(x: number, y: number): Promise<void>;
  pan(): void;
  stop(): Promise<number>;
}
declare global {
  interface Window {
    wt: Wt;
  }
}

/** Opens a fresh document on the app's origin with a viewer at 1:1 on `CENTRE`. */
async function openViewer(page: Page, origin: string, dzi: string) {
  // Same origin as the tiles, so the WebGL drawer may use them.
  await page.goto(`${origin}/api/health`);
  await page.setContent('<div id="v" style="position:fixed;inset:0;background:#000"></div>');
  await page.addScriptTag({ path: OSD_SCRIPT });
  await page.evaluate(install, { dzi, timeoutMs: TIMEOUT_MS });
  await page.evaluate(({ x, y }) => window.wt.show(x, y), CENTRE);
  return page.evaluate(() => window.wt.failed);
}

/**
 * Colours on a 3 × 3 grid around the window's centre, each paired with the source pixel under
 * it, from a screenshot. The grid stays well inside the image.
 */
async function sample(page: Page) {
  const { width, height } = page.viewportSize()!;
  const { data, info } = await sharp(await page.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const points: { at: { x: number; y: number }; colour: [number, number, number] }[] = [];
  for (const dy of [-250, 0, 250]) {
    for (const dx of [-400, 0, 400]) {
      const i = ((cy + dy) * info.width + (cx + dx)) * 3;
      points.push({
        at: { x: CENTRE.x + dx, y: CENTRE.y + dy },
        colour: [data[i]!, data[i + 1]!, data[i + 2]!],
      });
    }
  }
  return points;
}

const original = (x: number, y: number) => expectedColour(x, y, W, H);
const inverted = (x: number, y: number) => original(x, y).map((c) => 255 - c);

/** The sampled points whose colour isn't what `expected` says, for a readable failure. */
function mismatches(
  points: Awaited<ReturnType<typeof sample>>,
  expected: (x: number, y: number) => readonly number[],
) {
  return points
    .map((p) => ({ ...p, expected: expected(p.at.x, p.at.y) }))
    .filter((p) => !closeTo(p.colour, p.expected, TOLERANCE));
}

test('a cache rebuilt while it is viewed keeps loading, and a reload shows the new tiles', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'wt-rebuild-e2e-'));
  const workspace = resolveWorkspace({ WORKSPACE: join(dir, 'workspace') });
  await ensureWorkspace(workspace);
  const app = buildApp({ workspace, port: 0, logger: false });
  // Tile answers as the server sent them (the browser reports a revalidated tile as a 200).
  const tiles: { url: string; status: number; at: number }[] = [];
  app.addHook('onResponse', async (req, reply) => {
    if (req.url.startsWith('/tiles/'))
      tiles.push({ url: req.url, status: reply.statusCode, at: Date.now() });
  });
  try {
    const gradient = await makeSourceImage(dir, W, H);
    await sharp(gradient).tiff().toFile(join(workspace.root, SOURCE));
    await buildTileCache({ workspace, sourcePath: SOURCE });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const library = (await (await page.request.get(`${origin}/api/library`)).json()) as {
      sources: { path: string; cache: { dzi: string } }[];
    };
    const dzi = library.sources.find((s) => s.path === SOURCE)!.cache.dzi;

    // Before: the gradient; then a new page, answered from the HTTP cache after revalidation.
    expect(await openViewer(page, origin, dzi)).toBe(0);
    expect(mismatches(await sample(page), original)).toEqual([]);
    tiles.length = 0;
    expect(await openViewer(page, origin, dzi)).toBe(0);
    expect(tiles.filter((r) => r.status === 304)).not.toEqual([]);

    // Rebuild from the inverted gradient, at the same path, while that viewer keeps panning
    // onto tiles it hasn't loaded yet.
    const invertedFile = join(dir, 'inverted.tif');
    await sharp(gradient).negate({ alpha: false }).tiff().toFile(invertedFile);
    await rename(invertedFile, join(workspace.root, SOURCE));
    tiles.length = 0;
    await page.evaluate(() => window.wt.pan());
    const started = Date.now();
    await buildTileCache({ workspace, sourcePath: SOURCE });
    const finished = Date.now();
    // Keep going a little onto the new tiles.
    await page.waitForTimeout(300);
    const failed = await page.evaluate(() => window.wt.stop());
    expect(tiles.filter((r) => r.at >= started && r.at < finished)).not.toEqual([]);
    // Together, so a failure shows whether the server refused a tile, and when, against the swap.
    expect({
      failed,
      refused: tiles
        .filter((r) => r.status >= 400)
        .map((r) => ({ ...r, msAfterRebuild: r.at - finished })),
    }).toEqual({ failed: 0, refused: [] });

    // After: a new page in the same browser context draws the rebuilt tiles.
    expect(await openViewer(page, origin, dzi)).toBe(0);
    expect(mismatches(await sample(page), inverted)).toEqual([]);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
