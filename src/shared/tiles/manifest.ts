/**
 * A tile cache's `manifest.json`. See docs/design.md, "Tile cache as a separate build step".
 * Written last by the tile job; a cache folder without one isn't a cache.
 */

export interface TileSettings {
  format: 'jpeg';
  quality: number;
  /** Tile edge in pixels. */
  size: number;
  overlap: number;
  layout: 'dz';
}

/**
 * Current tile settings: 256 px JPEG tiles at quality 80 with no overlap, sharp's defaults.
 * The size estimate's 0.14 bytes per pixel was measured with these (src/shared/estimates.ts).
 * Changing them makes existing caches stale.
 */
export const TILE_SETTINGS: TileSettings = {
  format: 'jpeg',
  quality: 80,
  size: 256,
  overlap: 0,
  layout: 'dz',
};

export interface TileManifest {
  manifestVersion: 1;
  source: {
    /** Workspace-relative. */
    path: string;
    fileSize: number;
    /** The source's mtime, ISO 8601. */
    modified: string;
    width: number;
    height: number;
  };
  tiles: TileSettings;
  versions: { sharp: string; vips: string };
  build: {
    startedAt: string;
    finishedAt: string;
    seconds: number;
    /** Every file in the cache, manifest excluded. */
    bytes: number;
    files: number;
    tiles: number;
    /** Peak resident memory of the process that built it. */
    peakMemoryBytes: number;
  };
}
