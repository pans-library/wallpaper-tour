import { describe, expect, it } from 'vitest';
import {
  checkCache,
  currentTileVersions,
  sourceDifferences,
} from '../../src/shared/tiles/check.ts';
import { TILE_SETTINGS, type TileManifest } from '../../src/shared/tiles/manifest.ts';

const source = { width: 600, height: 400, fileSize: 12345 };
const manifest = (over: Partial<TileManifest> = {}): TileManifest => ({
  manifestVersion: 1,
  source: { path: 'sources/a.tif', modified: '2026-12-14T00:00:00.000Z', ...source },
  tiles: TILE_SETTINGS,
  versions: currentTileVersions(),
  build: {
    startedAt: '',
    finishedAt: '',
    seconds: 1,
    bytes: 1,
    files: 1,
    tiles: 1,
    peakMemoryBytes: 1,
  },
  ...over,
});

describe('cache check', () => {
  it('is ready when the source, settings and versions all match', () => {
    expect(checkCache(manifest(), source)).toEqual({ status: 'ready', reasons: [] });
  });

  it('is stale when only the settings or versions changed', () => {
    expect(checkCache(manifest({ tiles: { ...TILE_SETTINGS, quality: 90 } }), source)).toEqual({
      status: 'stale',
      reasons: ['settings'],
    });
    const old = manifest({ versions: { sharp: '0.30.0', vips: '8.14.0' } });
    expect(checkCache(old, source)).toEqual({ status: 'stale', reasons: ['versions'] });
  });

  it('is source-changed when the pixel size or file size differs, whatever else does', () => {
    expect(checkCache(manifest(), { ...source, fileSize: 1 })).toEqual({
      status: 'source-changed',
      reasons: ['file-size'],
    });
    const old = manifest({ versions: { sharp: '0.30.0', vips: '8.14.0' } });
    expect(checkCache(old, { ...source, width: 601 })).toEqual({
      status: 'source-changed',
      reasons: ['pixel-size', 'versions'],
    });
  });

  it('matches a tour without a file size on pixel size alone', () => {
    expect(sourceDifferences({ width: 600, height: 400 }, source)).toEqual([]);
    expect(sourceDifferences({ width: 600, height: 401 }, source)).toEqual(['pixel-size']);
  });
});
