import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE,
  ensureWorkspace,
  resolveInWorkspace,
  resolveWorkspace,
  toWorkspacePath,
} from '../../src/shared/workspace.ts';

describe('workspace', () => {
  it('defaults to workspace/ in the checkout', () => {
    expect(resolveWorkspace({}).root).toBe(DEFAULT_WORKSPACE);
    expect(DEFAULT_WORKSPACE).toBe(resolve(import.meta.dirname, '../../workspace'));
  });

  it('takes WORKSPACE, relative to the current folder', () => {
    const ws = resolveWorkspace({ WORKSPACE: 'my-ws' }, '/tmp/here');
    expect(ws.root).toBe('/tmp/here/my-ws');
    expect(ws.sources).toBe('/tmp/here/my-ws/sources');
    expect(ws.tiles).toBe('/tmp/here/my-ws/tiles');
    expect(resolveWorkspace({ WORKSPACE: '  ' }).root).toBe(DEFAULT_WORKSPACE);
  });

  it('creates the fixed subfolders', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wt-ws-'));
    try {
      await ensureWorkspace(resolveWorkspace({ WORKSPACE: join(dir, 'ws') }));
      expect((await readdir(join(dir, 'ws'))).sort()).toEqual([
        'exports',
        'sources',
        'tiles',
        'tours',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps relative paths inside the workspace', () => {
    const ws = resolveWorkspace({ WORKSPACE: '/w' });
    expect(resolveInWorkspace(ws, 'sources/a/b.tif')).toBe('/w/sources/a/b.tif');
    expect(resolveInWorkspace(ws, '../etc/passwd')).toBeNull();
    expect(resolveInWorkspace(ws, 'sources/../../x')).toBeNull();
    expect(resolveInWorkspace(ws, '/etc/passwd')).toBeNull();
    expect(resolveInWorkspace(ws, 'a\0b')).toBeNull();
    expect(toWorkspacePath(ws, '/w/sources/a/b.tif')).toBe('sources/a/b.tif');
  });
});
