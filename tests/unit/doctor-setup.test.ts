import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main as doctor } from '../../src/jobs/doctor-cli.ts';
import { checkNode, runChecks } from '../../src/jobs/doctor.ts';
import { main as setup } from '../../src/jobs/setup-cli.ts';
import { buildTileCache } from '../../src/jobs/tile.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

const noWallpapper = { findWallpapper: async () => null };
const withWallpapper = { findWallpapper: async () => '/opt/homebrew/bin/wallpapper' };
const idle = async () => false;

/** A PNG whose header claims `w` × `h` pixels: enough for a pixel size, far too big to tile. */
async function hugePng(file: string, w: number, h: number) {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  await writeFile(
    file,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.alloc(0))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

describe('doctor and setup', () => {
  let dir: string;
  let ws: Workspace;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-doctor-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const lines = () => {
    const out: string[] = [];
    return { out, push: (l: string) => out.push(l) };
  };
  const env = () => ({ WORKSPACE: dir });

  it('needs Node 26 or later', () => {
    expect(checkNode('26.15.0').status).toBe('ok');
    expect(checkNode('24.11.0')).toMatchObject({ status: 'fail', params: { required: 26 } });
  });

  it('passes a fresh workspace, and only warns when wallpapper is missing', async () => {
    const { out, push } = lines();
    expect(await doctor([], push, env(), withWallpapper)).toBe(0);
    expect(out.slice(2, -2).every((l) => l.startsWith('✓ '))).toBe(true);
    expect(out.at(-1)).toBe('Everything looks fine.');

    const missing = lines();
    expect(await doctor([], missing.push, env(), noWallpapper)).toBe(0);
    expect(missing.out).toContain(
      "! wallpapper isn't installed. It's only needed to turn an export into a HEIC, on a Mac.",
    );
    expect(missing.out.at(-1)).toBe('1 warning, nothing blocking.');
  });

  it('fails on an old Node, and exits 1', async () => {
    const { out, push } = lines();
    expect(await doctor([], push, env(), { ...withWallpapper, nodeVersion: '24.0.0' })).toBe(1);
    expect(out.find((l) => l.startsWith('✗'))).toMatch(/^✗ Node 24\.0\.0 is too old/);
    expect(out.at(-1)).toBe('1 problem needs fixing before the app will work.');
  });

  it('finds stale, orphaned and half-written caches, broken tours, and a full disk', async () => {
    await makeSourceImage(ws.sources, 300, 200, 'png');
    await buildTileCache({ workspace: ws, sourcePath: 'sources/source.png' });
    const manifestFile = join(ws.tiles, 'source-300x200', 'manifest.json');
    const m = JSON.parse(await readFile(manifestFile, 'utf8'));
    await writeFile(
      manifestFile,
      JSON.stringify({ ...m, versions: { ...m.versions, vips: '8.0.0' } }),
    );
    await makeSourceImage(join(ws.root), 50, 50, 'png').then(() =>
      buildTileCache({ workspace: ws, sourcePath: 'source.png' }),
    );
    await rm(join(ws.root, 'source.png'));
    for (const leftover of [join(ws.tiles, '.tmp-a-1x1-ab'), join(ws.exports, '.tmp-tour-cd')]) {
      await mkdir(leftover, { recursive: true });
      await writeFile(join(leftover, 'x'), 'abc');
    }
    await mkdir(join(ws.tours, 'broken'));
    await writeFile(join(ws.tours, 'broken', 'tour.json'), '{}');
    await hugePng(join(ws.sources, 'huge.png'), 100_000_000, 100_000_000);

    const checks = await runChecks({ workspace: ws, ...withWallpapper });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.disk).toMatchObject({ status: 'warn', params: { count: 1 } });
    expect(byId['caches.stale']).toMatchObject({ status: 'warn', params: { count: 1 } });
    expect(byId['caches.source-missing']).toMatchObject({ status: 'warn', params: { count: 1 } });
    expect(byId['half-written']).toMatchObject({ status: 'warn', params: { count: 2, size: 6 } });
    expect(byId.tours).toMatchObject({ status: 'warn', params: { names: 'broken' } });
    expect(byId.caches).toBeUndefined();
    expect(checks.every((c) => c.status !== 'fail')).toBe(true);

    const { out, push } = lines();
    expect(await doctor(['--fix'], push, env(), { ...withWallpapper, jobRunning: idle })).toBe(0);
    expect(out).toContain('Removed .tmp-a-1x1-ab (3 bytes).');
    expect(out).toContain('Removed .tmp-tour-cd (3 bytes).');
    expect(out.join('\n')).not.toContain('half-written');
    // --fix only removes half-written folders.
    expect((await readdir(ws.tiles)).sort()).toEqual(['source-300x200', 'source-50x50']);
    expect(await readdir(ws.tours)).toEqual(['broken']);
  });

  it('--fix puts back a cache or export a stopped rebuild moved aside, rather than deleting it', async () => {
    // Stopped between the swap's two renames: only the folders moved aside hold the old ones.
    const cacheAside = join(ws.tiles, '.tmp-frame_1-10x10-0123abcd-old');
    const exportAside = join(ws.exports, '.tmp-frame_2-89abcdef-old');
    for (const aside of [cacheAside, exportAside]) {
      await mkdir(aside);
      await writeFile(join(aside, 'kept'), 'old');
    }
    const { out, push } = lines();
    await doctor(['--fix'], push, env(), { ...withWallpapper, jobRunning: idle });
    expect(await readFile(join(ws.tiles, 'frame_1-10x10', 'kept'), 'utf8')).toBe('old');
    expect(await readFile(join(ws.exports, 'frame_2', 'kept'), 'utf8')).toBe('old');
    expect(await readdir(ws.tiles)).toEqual(['frame_1-10x10']);
    expect(await readdir(ws.exports)).toEqual(['frame_2']);
    expect(out).toContain(
      'Put back frame_1-10x10: a rebuild stopped after moving it aside to .tmp-frame_1-10x10-0123abcd-old.',
    );
  });

  it('--fix leaves everything alone while the server reports a running job', async () => {
    const live = join(ws.tiles, '.tmp-frame_1-10x10-0123abcd');
    await mkdir(live);
    await writeFile(join(live, 'x'), 'abc');
    const { out, push } = lines();
    await doctor(['--fix'], push, env(), { ...withWallpapper, jobRunning: async () => true });
    expect(await readdir(ws.tiles)).toEqual(['.tmp-frame_1-10x10-0123abcd']);
    expect(out).toContain(
      'A job is running, so --fix left the half-written folders alone. Run it again once the job has finished.',
    );
  });

  it('setup: explains where to put a source when there is none', async () => {
    const { out, push } = lines();
    expect(await setup([], { out: push, err: push }, env(), withWallpapper)).toBe(0);
    expect(out.at(-1)).toBe(
      `No source images yet. Download one (examples/README.md links the Orion Nebula image), put it in ${ws.sources}, and run scripts/setup again.`,
    );
  });

  it('setup: tiles the only untiled source, then says how to start the app', async () => {
    await makeSourceImage(ws.sources, 300, 200, 'png');
    const { out, push } = lines();
    expect(await setup([], { out: push, err: push }, env(), withWallpapper)).toBe(0);
    expect(out.join('\n')).toMatch(
      /Tiling sources\/source\.png \(300 × 200 px\)\. It needs about .+ of disk; .+ is free\.\n/,
    );
    expect(out.join('\n')).toMatch(/Built sources\/source\.png: 12 files/);
    expect(out.at(-1)).toBe(
      'Ready. Start the app with npm run build && npm start, then open http://127.0.0.1:4317',
    );
    expect(await readdir(ws.tiles)).toEqual(['source-300x200']);

    const again = lines();
    expect(await setup([], { out: again.push, err: again.push }, env(), withWallpapper)).toBe(0);
    expect(again.out).toContain('Every source in the workspace already has a tile cache.');
  });

  it('setup: asks which source when there are several, and tiles the one given', async () => {
    await makeSourceImage(ws.sources, 300, 200, 'png');
    await mkdir(join(ws.sources, 'b'));
    await makeSourceImage(join(ws.sources, 'b'), 100, 80, 'jpg');
    const { out, push } = lines();
    expect(await setup([], { out: push, err: push }, env(), withWallpapper)).toBe(2);
    expect(out.at(-1)).toBe(
      'Several sources have no tile cache yet. Run scripts/setup again with the one to tile first:\n  sources/b/source.jpg\n  sources/source.png',
    );
    const pick = lines();
    expect(
      await setup(
        ['sources/b/source.jpg'],
        { out: pick.push, err: pick.push },
        env(),
        withWallpapper,
      ),
    ).toBe(0);
    expect(await readdir(ws.tiles)).toEqual(['b-source-100x80']);
  });

  it('setup: stops before tiling a source the disk has no room for, and on a failed check', async () => {
    await hugePng(join(ws.sources, 'huge.png'), 100_000_000, 100_000_000);
    const { out, push } = lines();
    expect(await setup([], { out: push, err: push }, env(), withWallpapper)).toBe(1);
    expect(out.at(-1)).toMatch(
      /^Not enough free disk space to tile sources\/huge\.png: it needs about [\d,.]+ TB, and .+ is free\.$/,
    );
    expect(await readdir(ws.tiles)).toEqual([]);

    const old = lines();
    const code = await setup([], { out: old.push, err: old.push }, env(), {
      ...withWallpapper,
      nodeVersion: '20.0.0',
    });
    expect(code).toBe(1);
    expect(old.out.at(-1)).toBe('1 problem needs fixing before the app will work.');
  });
});
