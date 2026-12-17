import { cp, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { buildApp } from '../../src/server/app.ts';
import type { JobInfo } from '../../src/shared/jobs.ts';
import { clearCache } from '../../src/shared/tiles/clear.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

const slow = resolve(import.meta.dirname, '../fixtures/workers/slow.ts');
const CACHE = 'frame_1-source-600x400';
const SOURCE = 'sources/frame_1/source.tif';

describe('clearing a tile cache', () => {
  let dir: string;
  let ws: Workspace;
  let app: ReturnType<typeof buildApp>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-clear-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    for (const [folder, w, h] of [
      ['frame_1', 600, 400],
      ['frame_2', 300, 200],
    ] as const) {
      await mkdir(join(ws.sources, folder), { recursive: true });
      await makeSourceImage(join(ws.sources, folder), w, h, 'tif');
    }
    await buildTileCache({ workspace: ws, sourcePath: SOURCE });
    app = buildApp({ workspace: ws, jobs: { workerPath: slow } });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const clear = (name: string) => app.inject({ method: 'DELETE', url: `/api/caches/${name}` });
  const startTile = async (source: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: { kind: 'tile', source },
    });
    expect(res.statusCode).toBe(202);
    return res.json<JobInfo>();
  };

  it('removes the cache and a copy a rebuild moved aside, and keeps the source', async () => {
    const aside = `.tmp-${CACHE}-0123abcd-old`;
    await cp(join(ws.tiles, CACHE), join(ws.tiles, aside), { recursive: true });
    const before = (await app.inject({ url: '/api/caches' })).json<{
      caches: { name: string; bytes: number }[];
    }>();
    const bytes = before.caches.find((c) => c.name === CACHE)!.bytes;
    expect(bytes).toBeGreaterThan(0);

    const res = await clear(CACHE);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: CACHE, bytes });

    expect(await readdir(ws.tiles)).toEqual([]);
    expect((await stat(join(dir, SOURCE))).isFile()).toBe(true);
    expect((await app.inject({ url: `/tiles/${CACHE}/image.dzi` })).statusCode).toBe(404);
    const library = (await app.inject({ url: '/api/library' })).json<{
      sources: { path: string; cache: { status: string } }[];
    }>();
    expect(library.sources.find((s) => s.path === SOURCE)!.cache.status).toBe('none');
  });

  it('answers 404 when there is no cache, or the name is not a cache', async () => {
    expect((await clear('frame_2-source-300x200')).statusCode).toBe(404);
    for (const name of ['..', '.tmp-frame_1-source-600x400-0123abcd-old', '%2E%2E%2Fsources']) {
      expect((await clear(name)).statusCode, name).toBe(404);
    }
    expect((await stat(join(ws.tiles, CACHE, 'manifest.json'))).isFile()).toBe(true);
    expect((await stat(join(dir, SOURCE))).isFile()).toBe(true);
  });

  it('refuses while a tile job for that source runs', async () => {
    const job = await startTile(SOURCE);
    const res = await clear(CACHE);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'job-running', running: { id: job.id } });
    expect((await stat(join(ws.tiles, CACHE, 'manifest.json'))).isFile()).toBe(true);
  });

  it('clears while a tile job for another source runs', async () => {
    await startTile('sources/frame_2/source.tif');
    expect((await clear(CACHE)).statusCode).toBe(200);
  });

  it('checks for a job before moving anything', async () => {
    expect(await clearCache(ws, CACHE, () => true)).toBe('busy');
    expect(await readdir(ws.tiles)).toEqual([CACHE]);
    expect(await clearCache(ws, CACHE, () => false)).toBe('cleared');
    expect(await clearCache(ws, CACHE, () => false)).toBe('missing');
  });
});
