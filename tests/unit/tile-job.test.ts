import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTileCache, pyramidLevels, tileCount, TileJobError } from '../../src/jobs/tile.ts';
import { cacheStatus, MANIFEST_FILE } from '../../src/shared/tiles/cache.ts';
import { TILE_SETTINGS, type TileManifest } from '../../src/shared/tiles/manifest.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { closeTo, expectedColour, makeSourceImage, pixelAt } from '../helpers/source-image.ts';

// 3 × 2 tiles of 512 px at full size, so placement is checked across rows and columns.
const W = 1200;
const H = 800;

describe('pyramid', () => {
  it('halves down to 1 × 1', () => {
    const levels = pyramidLevels(W, H);
    expect(levels).toHaveLength(12);
    expect(levels[0]).toEqual({ width: 1, height: 1 });
    expect(levels[10]).toEqual({ width: 600, height: 400 });
    expect(levels[11]).toEqual({ width: 1200, height: 800 });
  });

  it('counts tiles', () => {
    // 512 px: 3 × 2 at full size, 2 × 1 at 600 × 400, then one per level for the other 10.
    expect(tileCount(W, H)).toBe(6 + 2 + 10);
    // 256 px: 5 × 4, 3 × 2, 2 × 1, then one per level for the other 9.
    expect(tileCount(W, H, 256)).toBe(20 + 6 + 2 + 9);
    // Orion at 512 px: 109 × 113 tiles at full size; 65,601 in all at 256 px.
    expect(tileCount(55320, 57844)).toBeGreaterThan(109 * 113);
    expect(tileCount(55320, 57844, 256)).toBe(65_601);
  });
});

describe('tile job', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-tile-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, W, H, 'tif');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('writes the DZI, tiles and manifest, then renames into place', async () => {
    const progress: number[] = [];
    const { dir: cache, manifest } = await buildTileCache({
      workspace: ws,
      sourcePath: 'sources/source.tif',
      onProgress: (p) => progress.push(p.done / p.total),
      progressIntervalMs: 5,
    });
    expect(cache).toBe(join(ws.tiles, 'source-1200x800'));
    expect(await cacheStatus(cache)).toBe('ready');
    expect((await readdir(ws.tiles)).filter((n) => n.startsWith('.'))).toEqual([]);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);

    const dzi = await readFile(join(cache, 'image.dzi'), 'utf8');
    expect(dzi).toContain(`TileSize="${TILE_SETTINGS.size}"`);
    expect(dzi).toContain('Overlap="0"');
    expect(dzi).toMatch(/Width="1200"/);

    const top = join(cache, 'image_files', '11');
    expect((await readdir(top)).sort()).toEqual([
      '0_0.jpeg',
      '0_1.jpeg',
      '1_0.jpeg',
      '1_1.jpeg',
      '2_0.jpeg',
      '2_1.jpeg',
    ]);

    const onDisk = JSON.parse(await readFile(join(cache, MANIFEST_FILE), 'utf8')) as TileManifest;
    expect(onDisk).toEqual(manifest);
    expect(manifest.source).toMatchObject({ path: 'sources/source.tif', width: W, height: H });
    expect(manifest.source.fileSize).toBeGreaterThan(0);
    expect(manifest.tiles).toEqual(TILE_SETTINGS);
    expect(manifest.versions.vips).toBe(sharp.versions.vips);
    expect(manifest.build.tiles).toBe(tileCount(W, H));
    expect(manifest.build.files).toBeGreaterThanOrEqual(tileCount(W, H) + 1);
    expect(manifest.build.bytes).toBeGreaterThan(0);
    expect(manifest.build.peakMemoryBytes).toBeGreaterThan(0);
  });

  it('puts each part of the source in the right tile', async () => {
    const top = join(ws.tiles, 'source-1200x800', 'image_files', '11');
    // Tile <col>_<row> pixel (tx, ty) is source (512 × col + tx, 512 × row + ty).
    for (const [tile, tx, ty, sx, sy] of [
      ['1_1.jpeg', 128, 64, 640, 576],
      ['2_0.jpeg', 88, 128, 1112, 128],
      ['0_1.jpeg', 128, 144, 128, 656],
    ] as const) {
      const actual = await pixelAt(join(top, tile), tx, ty);
      expect(actual, `${tile} at ${tx},${ty}`).toSatisfy((a: number[]) =>
        closeTo(a, expectedColour(sx, sy, W, H)),
      );
    }
    // The 600 × 400 level halves the image: its tile 1_0 pixel (44, 200) is source (1112, 400).
    const half = join(ws.tiles, 'source-1200x800', 'image_files', '10', '1_0.jpeg');
    expect(await pixelAt(half, 44, 200)).toSatisfy((a: number[]) =>
      closeTo(a, expectedColour(1112, 400, W, H)),
    );
  });

  it('replaces an existing cache', async () => {
    const first = await readFile(join(ws.tiles, 'source-1200x800', MANIFEST_FILE), 'utf8');
    await buildTileCache({ workspace: ws, sourcePath: 'sources/source.tif' });
    const second = await readFile(join(ws.tiles, 'source-1200x800', MANIFEST_FILE), 'utf8');
    expect(second).not.toBe(first);
    expect((await readdir(ws.tiles)).sort()).toEqual(['source-1200x800']);
  });

  it('refuses sources it can not use, and leaves nothing behind', async () => {
    const run = (sourcePath: string) => buildTileCache({ workspace: ws, sourcePath });
    await expect(run('../outside.tif')).rejects.toMatchObject({ code: 'outside-workspace' });
    await expect(run('sources/missing.tif')).rejects.toMatchObject({ code: 'not-found' });
    await writeFile(join(ws.sources, 'bad.tif'), 'not a tiff');
    const err = await run('sources/bad.tif').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TileJobError);
    expect(err).toMatchObject({ code: 'unreadable' });
    expect((await readdir(ws.tiles)).sort()).toEqual(['source-1200x800']);
  });
});
