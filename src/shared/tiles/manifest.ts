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
 * Current tile settings: 512 px JPEG tiles at quality 80 with no overlap. Changing them makes
 * existing caches stale (still usable; a rebuild is offered).
 *
 * Why 512 and not sharp's default 256: a 512 px tile carries four times the pixels, so a screen
 * needs about a quarter of the requests. Measured on the Orion source in OpenSeadragon at
 * 2560 × 1267: 66 tile requests per screen instead of 231, each zoom step loaded in about 1.4 s
 * instead of 5.5 s, smoother panning, a quarter of the files on disk (16,562 instead of 65,603)
 * and a 25% faster build, at the same disk size. tests/e2e/tile-perf.spec.ts keeps checking that
 * 512 px loads with far fewer requests and faster than 256 px. Quality 90 and an overlap of 1
 * doubled the disk size with no visible speed difference, so they stay at 80 and 0.
 */
export const TILE_SETTINGS: TileSettings = {
  format: 'jpeg',
  quality: 80,
  size: 512,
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
