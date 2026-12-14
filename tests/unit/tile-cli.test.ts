import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, toSourcePath } from '../../src/jobs/tile-cli.ts';
import { sha256File } from '../../src/shared/tiles/inventory.ts';
import { resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

async function run(ws: Workspace, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    argv,
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    {
      WORKSPACE: ws.root,
    },
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const tour = (path: string, width: number, height: number, sha256?: string) =>
  JSON.stringify({ name: 'x', source: { path, width, height, ...(sha256 ? { sha256 } : {}) } });

describe('tile CLI', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-cli-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await mkdir(ws.sources, { recursive: true });
    await makeSourceImage(ws.sources, 300, 200, 'png');
    await mkdir(join(ws.sources, 'b'), { recursive: true });
    await makeSourceImage(join(ws.sources, 'b'), 100, 80, 'jpg');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('takes workspace-relative paths or paths into the workspace', () => {
    expect(toSourcePath(ws, 'sources/a.tif', '/elsewhere')).toBe('sources/a.tif');
    expect(toSourcePath(ws, 'a.tif', ws.sources)).toBe('sources/a.tif');
    expect(toSourcePath(ws, join(ws.sources, 'x', 'y.tif'))).toBe('sources/x/y.tif');
  });

  it('prints usage, and refuses a missing source', async () => {
    expect((await run(ws, '--help')).out).toContain('npm run tile -- --list');
    const none = await run(ws);
    expect(none.code).toBe(2);
    expect(none.err).toContain('Give a source to tile');
    const missing = await run(ws, 'sources/nope.tif');
    expect(missing.code).toBe(1);
    expect(missing.err).toBe("sources/nope.tif wasn't found in the workspace.");
  });

  it('builds caches and lists them', async () => {
    expect((await run(ws, '--list')).out).toMatch(/^No tile caches in /);
    const built = await run(ws, 'sources/source.png');
    expect(built.code).toBe(0);
    expect(built.out).toMatch(/^0% · 0 of 10 tiles · /);
    expect(built.out).toMatch(/Built sources\/source\.png: 12 files, [\d.]+ kB, in [\d.]+ sec\.$/);
    await run(ws, 'sources/b/source.jpg');
    await mkdir(join(ws.tiles, '.tmp-leftover'));
    await writeFile(join(ws.tiles, '.tmp-leftover', 'x'), 'abc');

    const { out } = await run(ws, '--list');
    const lines = out.split('\n');
    expect(lines[0]).toMatch(/^Cache\s+Source\s+Size\s+Built\s+State$/);
    expect(lines[1]).toMatch(/^\.tmp-leftover\s+3 bytes\s+half-written$/);
    expect(lines[2]).toMatch(
      /^b-source-100x80\s+sources\/b\/source\.jpg\s+.+\s+\d{4}-\d\d-\d\d\s+ready$/,
    );
    expect(lines[3]).toMatch(/^source-300x200\s+sources\/source\.png .+ready$/);
    expect(lines[4]).toMatch(/^3 caches, .+ in all\.$/);
  });

  it('prunes half-written caches and ones no tour uses', async () => {
    await mkdir(join(ws.tours, 'one'), { recursive: true });
    await writeFile(join(ws.tours, 'one', 'tour.json'), tour('sources/source.png', 300, 200));
    const dry = await run(ws, '--prune', '--dry-run');
    expect(dry.out).toMatch(
      /^Would remove \.tmp-leftover \(3 bytes\)\.\nWould remove b-source-100x80/,
    );
    expect(dry.out).toMatch(/2 caches would be removed, freeing .+\. Run without --dry-run/);
    expect((await readdir(ws.tiles)).length).toBe(3);

    const real = await run(ws, '--prune');
    expect(real.out).toMatch(/2 caches removed, .+ freed\.$/);
    expect(await readdir(ws.tiles)).toEqual(['source-300x200']);
    expect((await run(ws, '--prune')).out).toBe('Nothing to prune: every cache is used by a tour.');
    expect(await readdir(join(ws.sources, 'b'))).toEqual(['source.jpg']);
  });

  it('marks a cache whose source changed', async () => {
    await makeSourceImage(ws.sources, 300, 200, 'png').then(() =>
      writeFile(join(ws.sources, 'source.png'), Buffer.alloc(10)),
    );
    expect((await run(ws, '--list')).out).toMatch(/source-300x200 .+source changed/);
    await makeSourceImage(ws.sources, 300, 200, 'png');
  });

  it('marks a cache built with other tile versions as out of date', async () => {
    const file = join(ws.tiles, 'source-300x200', 'manifest.json');
    const original = await readFile(file, 'utf8');
    try {
      const m = JSON.parse(original);
      await writeFile(file, JSON.stringify({ ...m, versions: { ...m.versions, vips: '8.0.0' } }));
      expect((await run(ws, '--list')).out).toMatch(/source-300x200 .+out of date$/m);
    } finally {
      await writeFile(file, original);
    }
  });

  it('verifies a source against the tours that record its hash', async () => {
    const hash = await sha256File(join(ws.sources, 'source.png'));
    const none = await run(ws, '--verify', 'sources/source.png');
    expect(none.out).toContain(`SHA-256: ${hash}`);
    expect(none.out).toContain('No tour records a SHA-256 for this source.');

    await mkdir(join(ws.tours, 'two'), { recursive: true });
    await writeFile(join(ws.tours, 'two', 'tour.json'), tour('sources/source.png', 300, 200, hash));
    await mkdir(join(ws.tours, 'three'), { recursive: true });
    await writeFile(
      join(ws.tours, 'three', 'tour.json'),
      tour('sources/source.png', 300, 200, 'f'.repeat(64)),
    );
    const res = await run(ws, '--verify', 'sources/source.png');
    expect(res.code).toBe(1);
    expect(res.out).toContain('Matches tours/two/tour.json.');
    expect(res.err).toBe(`Doesn't match tours/three/tour.json, which expects ${'f'.repeat(64)}.`);
  });
});
