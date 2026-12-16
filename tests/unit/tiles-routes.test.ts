import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { buildApp } from '../../src/server/app.ts';
import { MANIFEST_FILE } from '../../src/shared/tiles/cache.ts';
import type { TileManifest } from '../../src/shared/tiles/manifest.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { closeTo, expectedColour, makeSourceImage } from '../helpers/source-image.ts';

const W = 600;
const H = 400;

describe('tile serving', () => {
  let dir: string;
  let ws: Workspace;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-serve-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, W, H, 'tif');
    await buildTileCache({ workspace: ws, sourcePath: 'sources/source.tif' });
    // Leftovers that must never be served: a build in progress and a folder with no manifest.
    for (const name of ['.tmp-source-600x400-abcd', 'unfinished-10x10']) {
      await mkdir(join(ws.tiles, name, 'image_files', '0'), { recursive: true });
      await writeFile(join(ws.tiles, name, 'image.dzi'), '<Image/>');
    }
    app = buildApp({ workspace: ws });
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const get = (url: string) => app.inject({ method: 'GET', url });

  it('serves a finished pyramid as plain files', async () => {
    const dzi = await get('/tiles/source-600x400/image.dzi');
    expect(dzi.statusCode).toBe(200);
    expect(dzi.body).toContain('Width="600"');
    expect(dzi.headers.etag).toBeDefined();

    // Full-size level 10, tile column 1 row 0: source pixels from (512, 0), 88 px wide.
    const tile = await get('/tiles/source-600x400/image_files/10/1_0.jpeg');
    expect(tile.statusCode).toBe(200);
    expect(tile.headers['content-type']).toBe('image/jpeg');
    const { data } = await sharp(tile.rawPayload)
      .extract({ left: 44, top: 200, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(closeTo([...data], expectedColour(556, 200, W, H))).toBe(true);
  });

  it('serves nothing from half-written or unknown folders, or outside tiles/', async () => {
    for (const url of [
      '/tiles/.tmp-source-600x400-abcd/image.dzi',
      '/tiles/unfinished-10x10/image.dzi',
      '/tiles/missing-1x1/image.dzi',
      '/tiles/source-600x400/image_files/10/9_9.jpeg',
      '/tiles/',
      '/tiles/source-600x400/',
      '/tiles/..%2Fsources%2Fsource.tif',
      '/tiles/source-600x400/../../sources/source.tif',
      '/tiles/source-600x400/%2e%2e/%2e%2e/sources/source.tif',
    ]) {
      // 404, or 403 from @fastify/static for a bare folder: either way nothing is served or listed.
      expect([403, 404], url).toContain((await get(url)).statusCode);
    }
  });

  it('serves the cache a rebuild has just moved aside, until the new one is in place', async () => {
    // The swap's first rename: the live folder goes aside, under the rebuild's temporary name.
    const live = join(ws.tiles, 'source-600x400');
    const aside = join(ws.tiles, '.tmp-source-600x400-0123abcd-old');
    const url = '/tiles/source-600x400/image_files/10/1_0.jpeg';
    const before = (await get(url)).rawPayload;
    await rename(live, aside);
    try {
      const tile = await get(url);
      expect(tile.statusCode).toBe(200);
      expect(tile.rawPayload.equals(before)).toBe(true);
      expect((await get('/tiles/source-600x400/image.dzi')).statusCode).toBe(200);
      expect((await get('/tiles/source-600x400/image_files/10/9_9.jpeg')).statusCode).toBe(404);
      // Never by its own name.
      expect((await get('/tiles/.tmp-source-600x400-0123abcd-old/image.dzi')).statusCode).toBe(404);
    } finally {
      await rename(aside, live);
    }
  });

  it('answers every tile request while the cache is rebuilt and swapped', async () => {
    const urls = ['image.dzi', 'image_files/10/0_0.jpeg', 'image_files/10/1_0.jpeg'].map(
      (f) => `/tiles/source-600x400/${f}`,
    );
    const statuses = new Map<number, number>();
    let building = true;
    const requests = async () => {
      for (let i = 0; building; i++) {
        const { statusCode } = await get(urls[i % urls.length]!);
        statuses.set(statusCode, (statuses.get(statusCode) ?? 0) + 1);
      }
    };
    const build = buildTileCache({ workspace: ws, sourcePath: 'sources/source.tif' }).finally(
      () => (building = false),
    );
    // Several at once, so some are always in flight when the folders are renamed.
    await Promise.all([build, ...Array.from({ length: 8 }, requests)]);
    expect([...statuses.keys()]).toEqual([200]);
  });

  it('lists caches with their state and where to load them', async () => {
    const manifestFile = join(ws.tiles, 'source-600x400', MANIFEST_FILE);
    const original = await readFile(manifestFile, 'utf8');
    try {
      const m = JSON.parse(original) as TileManifest;
      await writeFile(
        manifestFile,
        JSON.stringify({ ...m, versions: { ...m.versions, sharp: '0.1.0' } }),
      );
      const { caches } = (await get('/api/caches')).json<{ caches: Record<string, unknown>[] }>();
      // A job's `.tmp-*` folder isn't a cache, so the Library's size leaves it out.
      expect(caches.map((c) => [c.name, c.state, c.dzi])).toEqual([
        ['source-600x400', 'stale', '/tiles/source-600x400/image.dzi'],
        ['unfinished-10x10', 'half-written', null],
      ]);
      expect(caches[0]).toMatchObject({ reasons: ['versions'] });
      expect(caches[0]).not.toHaveProperty('dir');
      // Stale tiles still work: the app offers a rebuild, it doesn't hide them.
      expect((await get('/tiles/source-600x400/image.dzi')).statusCode).toBe(200);
    } finally {
      await writeFile(manifestFile, original);
    }
  });
});
