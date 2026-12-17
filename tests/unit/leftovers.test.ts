import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serverJobRunning } from '../../src/jobs/doctor-cli.ts';
import { buildApp } from '../../src/server/app.ts';
import { sweepLeftovers } from '../../src/server/sweep.ts';
import { asideName } from '../../src/shared/tiles/cache.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';

describe('half-written job folders', () => {
  let dir: string;
  let ws: Workspace;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-leftovers-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  /** A folder holding one file with `content`. */
  async function folder(path: string, content = 'abc') {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'manifest.json'), content);
  }

  it('the startup sweep removes leftovers and says how much it freed', async () => {
    await folder(join(ws.tiles, '.tmp-frame_1-10x10-0123abcd'));
    await folder(join(ws.exports, '.tmp-frame_2-89abcdef'), 'abcdef');
    await folder(join(ws.tiles, 'frame_1-10x10'), 'finished');

    const { result, lines } = await sweepLeftovers(ws);
    expect(await readdir(ws.tiles)).toEqual(['frame_1-10x10']);
    expect(await readdir(ws.exports)).toEqual([]);
    expect(result.restored).toEqual([]);
    expect(lines).toEqual([
      "Removed 2 half-written folders left by jobs that didn't finish, freeing 9 bytes: .tmp-frame_2-89abcdef, .tmp-frame_1-10x10-0123abcd.",
    ]);
  });

  it('puts back a cache or export whose rebuild stopped between its two renames', async () => {
    await folder(join(ws.tiles, '.tmp-frame_1-10x10-0123abcd-old'), 'old cache');
    // The new build that never made it in: a partial folder, removed.
    await folder(join(ws.tiles, '.tmp-frame_1-10x10-0123abcd'), 'new cache');
    await folder(join(ws.exports, '.tmp-frame_2-89abcdef-old'), 'old export');

    const { result, lines } = await sweepLeftovers(ws);
    expect(await readdir(ws.tiles)).toEqual(['frame_1-10x10']);
    expect(await readFile(join(ws.tiles, 'frame_1-10x10', 'manifest.json'), 'utf8')).toBe(
      'old cache',
    );
    expect(await readdir(ws.exports)).toEqual(['frame_2']);
    expect(await readFile(join(ws.exports, 'frame_2', 'manifest.json'), 'utf8')).toBe('old export');
    expect(result.restored.map((l) => l.to).sort()).toEqual(['frame_1-10x10', 'frame_2']);
    expect(lines).toContain(
      'Put back frame_1-10x10: a rebuild stopped after moving it aside to .tmp-frame_1-10x10-0123abcd-old.',
    );
  });

  it('removes a folder moved aside when its cache is back in place', async () => {
    await folder(join(ws.tiles, '.tmp-frame_1-10x10-0123abcd-old'), 'old cache');
    await folder(join(ws.tiles, 'frame_1-10x10'), 'new cache');

    const { result } = await sweepLeftovers(ws);
    expect(await readdir(ws.tiles)).toEqual(['frame_1-10x10']);
    expect(await readFile(join(ws.tiles, 'frame_1-10x10', 'manifest.json'), 'utf8')).toBe(
      'new cache',
    );
    expect(result.removed.map((l) => l.name)).toEqual(['.tmp-frame_1-10x10-0123abcd-old']);
  });

  it('says nothing when there is nothing to clean up', async () => {
    await folder(join(ws.tiles, 'frame_1-10x10'));
    expect((await sweepLeftovers(ws)).lines).toEqual([]);
    expect(await readdir(ws.tiles)).toEqual(['frame_1-10x10']);
  });

  it('knows a folder moved aside from a build folder', () => {
    expect(asideName('.tmp-frame_1-10x10-0123abcd-old')).toBe('frame_1-10x10');
    expect(asideName('.tmp-frame_1-10x10-0123abcd')).toBeNull();
    expect(asideName('.tmp-frame_1-old')).toBeNull();
    expect(asideName('frame_1-10x10')).toBeNull();
  });

  it('doctor reads whether a job is running from the server, and treats no server as none', async () => {
    const app = buildApp({ workspace: ws, logger: false });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as { port: number };
    try {
      expect(await serverJobRunning({ PORT: String(port) })).toBe(false);
    } finally {
      await app.close();
    }
    expect(await serverJobRunning({ PORT: String(port) })).toBe(false);

    // What the server answers with a job running, as GET /api/jobs shapes it.
    const busy = createServer((_req, res) => res.end(JSON.stringify({ running: { id: 'j1' } })));
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve));
    try {
      const busyPort = (busy.address() as { port: number }).port;
      expect(await serverJobRunning({ PORT: String(busyPort) })).toBe(true);
    } finally {
      busy.close();
    }
  });
});
