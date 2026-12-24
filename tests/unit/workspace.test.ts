import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ensureWorkspace,
  resolveInWorkspace,
  workspaceAt,
  toWorkspacePath,
} from '../../src/shared/workspace.ts';

describe('workspace', () => {
  it('has fixed subfolders in one folder', () => {
    expect(workspaceAt('/w')).toEqual({
      root: '/w',
      sources: '/w/sources',
      tiles: '/w/tiles',
      tours: '/w/tours',
      exports: '/w/exports',
    });
  });

  it('creates the fixed subfolders', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wt-ws-'));
    try {
      await ensureWorkspace(workspaceAt(join(dir, 'ws')));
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
    const ws = workspaceAt('/w');
    expect(resolveInWorkspace(ws, 'sources/a/b.tif')).toBe('/w/sources/a/b.tif');
    expect(resolveInWorkspace(ws, '../etc/passwd')).toBeNull();
    expect(resolveInWorkspace(ws, 'sources/../../x')).toBeNull();
    expect(resolveInWorkspace(ws, '/etc/passwd')).toBeNull();
    expect(resolveInWorkspace(ws, 'a\0b')).toBeNull();
    expect(toWorkspacePath(ws, '/w/sources/a/b.tif')).toBe('sources/a/b.tif');
  });
});
