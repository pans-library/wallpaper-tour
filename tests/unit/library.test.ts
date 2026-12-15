import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listSources } from '../../src/server/library.ts';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { cacheName, MANIFEST_FILE } from '../../src/shared/tiles/cache.ts';
import type { TileManifest } from '../../src/shared/tiles/manifest.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';

const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#203040' } });

describe('library', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-library-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await mkdir(join(ws.sources, 'nested', 'deeper'), { recursive: true });
    await solid(40, 30)
      .tiff()
      .toFile(join(ws.sources, 'nested', 'deeper', 'b.tif'));
    await solid(20, 10).png().toFile(join(ws.sources, 'a.PNG'));
    await writeFile(join(ws.sources, 'broken.jpg'), 'not an image');
    await writeFile(join(ws.sources, 'notes.txt'), 'ignored');
    await solid(5, 5).png().toFile(join(ws.sources, '.hidden.png'));
    // Linked in from elsewhere: a file is listed. Folders are not followed: one outside the
    // workspace, one that links back into sources/ (a loop), and a link to a missing file.
    await solid(8, 8).jpeg().toFile(join(dir, 'outside.jpg'));
    await symlink(join(dir, 'outside.jpg'), join(ws.sources, 'linked.jpg'));
    await mkdir(join(dir, 'elsewhere'));
    await solid(6, 6)
      .png()
      .toFile(join(dir, 'elsewhere', 'frame_1.png'));
    await symlink(join(dir, 'elsewhere'), join(ws.sources, 'linked-folder'));
    await symlink(join(ws.sources, 'nested'), join(ws.sources, 'nested', 'loop'));
    await symlink(join(dir, 'missing.png'), join(ws.sources, 'dangling.png'));
    // A finished cache for b.tif
    await buildTileCache({ workspace: ws, sourcePath: 'sources/nested/deeper/b.tif' });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('lists images at any depth with size, pixel size and cache status', async () => {
    const sources = await listSources(ws);
    expect(sources.map((s) => s.path)).toEqual([
      'sources/a.PNG',
      'sources/broken.jpg',
      'sources/linked.jpg',
      'sources/nested/deeper/b.tif',
    ]);
    const [a, broken, linked, b] = sources;
    expect(linked).toMatchObject({ width: 8, height: 8, format: 'jpeg' });
    expect(a).toMatchObject({
      width: 20,
      height: 10,
      format: 'png',
      cache: { name: 'a-20x10', status: 'none', reasons: [], dzi: null },
    });
    expect(a!.fileSize).toBeGreaterThan(0);
    expect(Date.parse(a!.modified)).not.toBeNaN();
    expect(broken).toMatchObject({ width: null, height: null, format: null, cache: null });
    expect(b).toMatchObject({
      width: 40,
      height: 30,
      format: 'tiff',
      cache: {
        name: 'nested-deeper-b-40x30',
        status: 'ready',
        reasons: [],
        dzi: '/tiles/nested-deeper-b-40x30/image.dzi',
      },
    });
  });

  it('marks a cache stale after a version change, and source-changed when the file differs', async () => {
    const manifestFile = join(ws.tiles, 'nested-deeper-b-40x30', MANIFEST_FILE);
    const original = await readFile(manifestFile, 'utf8');
    const statusOf = async () =>
      (await listSources(ws)).find((s) => s.path === 'sources/nested/deeper/b.tif')!.cache;
    try {
      const m = JSON.parse(original) as TileManifest;
      await writeFile(
        manifestFile,
        JSON.stringify({ ...m, versions: { ...m.versions, vips: '0.0.1' } }),
      );
      expect(await statusOf()).toMatchObject({ status: 'stale', reasons: ['versions'] });

      await writeFile(manifestFile, JSON.stringify({ ...m, source: { ...m.source, fileSize: 1 } }));
      expect(await statusOf()).toMatchObject({ status: 'source-changed', reasons: ['file-size'] });
    } finally {
      await writeFile(manifestFile, original);
    }
    expect(await statusOf()).toMatchObject({ status: 'ready' });
  });

  it('names caches by source path and pixel size', () => {
    expect(cacheName('sources/orion-nebula/Full-Res-For-Print.tif', 55320, 57844)).toBe(
      'orion-nebula-Full-Res-For-Print-55320x57844',
    );
    expect(cacheName('sources/My Image (v2).tiff', 10, 20)).toBe('My-Image-v2-10x20');
    expect(cacheName('sources/.x.tif', 1, 1)).toBe('x-1x1');
  });
});
