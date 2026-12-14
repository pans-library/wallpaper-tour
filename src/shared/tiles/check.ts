/**
 * Does a tile cache still match its source, and was it built the way the tiler builds now?
 * See docs/design.md, "Tile cache as a separate build step". Node only.
 *
 * Sources are matched by pixel size and file size, which is instant; nothing is hashed.
 * - `source-changed`: the source's pixel size or file size differs from the manifest. The tiles
 *   may show a different image, so the cache needs a rebuild before it's used.
 * - `stale`: the source matches, but the tile settings or the sharp/libvips versions differ.
 *   The tiles still work, and the app offers a rebuild.
 */
import sharp from 'sharp';
import { TILE_SETTINGS, type TileManifest, type TileSettings } from './manifest.ts';

export type CacheCheckStatus = 'ready' | 'stale' | 'source-changed';
export type CacheCheckReason = 'pixel-size' | 'file-size' | 'settings' | 'versions';

export interface CacheCheck {
  status: CacheCheckStatus;
  /** Every difference found, the source's first. Empty when ready. */
  reasons: CacheCheckReason[];
}

export interface TileVersions {
  sharp: string;
  vips: string;
}

/** The sharp and libvips this install tiles with. */
export function currentTileVersions(): TileVersions {
  return { sharp: sharp.versions.sharp ?? '', vips: sharp.versions.vips };
}

/**
 * How a source on disk differs from the one a cache (or a tour) was made from. An `expected`
 * without a file size is matched on pixel size alone.
 */
export function sourceDifferences(
  expected: { width: number; height: number; fileSize?: number },
  actual: { width: number; height: number; fileSize: number },
): CacheCheckReason[] {
  const reasons: CacheCheckReason[] = [];
  if (expected.width !== actual.width || expected.height !== actual.height) {
    reasons.push('pixel-size');
  }
  if (expected.fileSize !== undefined && expected.fileSize !== actual.fileSize) {
    reasons.push('file-size');
  }
  return reasons;
}

export function checkCache(
  manifest: TileManifest,
  source: { width: number; height: number; fileSize: number },
  current: { settings: TileSettings; versions: TileVersions } = {
    settings: TILE_SETTINGS,
    versions: currentTileVersions(),
  },
): CacheCheck {
  const reasons = sourceDifferences(manifest.source, source);
  const sourceChanged = reasons.length > 0;
  if (!sameSettings(manifest.tiles, current.settings)) reasons.push('settings');
  if (
    manifest.versions.sharp !== current.versions.sharp ||
    manifest.versions.vips !== current.versions.vips
  ) {
    reasons.push('versions');
  }
  const status = sourceChanged ? 'source-changed' : reasons.length > 0 ? 'stale' : 'ready';
  return { status, reasons };
}

function sameSettings(a: TileSettings, b: TileSettings): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof TileSettings>;
  return [...keys].every((k) => a[k] === b[k]);
}

/** Reads a source's pixel size from its header; null if sharp can't read it. */
export async function readPixelSize(
  file: string,
): Promise<{ width: number; height: number } | null> {
  try {
    // Sources are far past sharp's default pixel limit; metadata reads only the header.
    const meta = await sharp(file, { limitInputPixels: false }).metadata();
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
  } catch {
    return null;
  }
}
