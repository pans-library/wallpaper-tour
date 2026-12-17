/**
 * Where a source's tile cache lives and whether it is finished. Node only.
 * See docs/design.md, "Tile cache as a separate build step".
 *
 * Each cache is `tiles/<source name>-<width>x<height>/` with `image.dzi`, `image_files/` and
 * `manifest.json`. The tiler writes into a temporary folder and renames it into place, so only
 * a folder with a manifest counts as a cache.
 */
import { randomBytes } from 'node:crypto';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { Workspace } from '../workspace.ts';

export const MANIFEST_FILE = 'manifest.json';
export const DZI_FILE = 'image.dzi';
export const TILES_FOLDER = 'image_files';

export type CacheStatus = 'none' | 'ready';

/**
 * The cache folder name for a source. `sourcePath` is workspace-relative
 * (`sources/orion-nebula/Full-Res-For-Print.tif`): the leading `sources/` and the extension are
 * dropped, folders are joined with `-`, and anything outside `[A-Za-z0-9._-]` becomes `-`.
 */
export function cacheName(sourcePath: string, width: number, height: number): string {
  const parts = sourcePath.split('/').filter(Boolean);
  if (parts[0] === 'sources' && parts.length > 1) parts.shift();
  const last = parts.length - 1;
  parts[last] = parts[last]!.replace(/\.[^.]+$/, '');
  const name = parts
    .join('-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|-+$/g, '');
  return `${name || 'source'}-${width}x${height}`;
}

/** Absolute path of a source's cache folder. */
export function cacheDir(ws: Workspace, sourcePath: string, width: number, height: number): string {
  return join(ws.tiles, cacheName(sourcePath, width, height));
}

/** `ready` once the finished manifest is in place, otherwise `none`. */
export async function cacheStatus(dir: string): Promise<CacheStatus> {
  try {
    await access(join(dir, MANIFEST_FILE));
    return 'ready';
  } catch {
    return 'none';
  }
}

/** A fresh temporary folder for a build of the cache `name`: `tiles/.tmp-<name>-<8 hex>`. */
export function tempCacheDir(ws: Workspace, name: string): string {
  return join(ws.tiles, `.tmp-${name}-${randomBytes(4).toString('hex')}`);
}

/**
 * Where a rebuild moves the cache it replaces, next to its temporary folder. Two renames swap
 * the new cache in, so between them the cache is only here; the tile route looks here then.
 */
export function asideDir(tempDir: string): string {
  return `${tempDir}-old`;
}

/** Whether a folder in `tiles/` is the cache `name`, moved aside by a rebuild's swap. */
export function isAsideOf(folder: string, name: string): boolean {
  return asideName(folder) === name;
}

/**
 * The name of the folder a swap moved aside to `folder` (`.tmp-<name>-<8 hex>-old`), or null
 * if `folder` isn't one. Exports swap the same way, so this holds in `exports/` too.
 */
export function asideName(folder: string): string | null {
  return /^\.tmp-(.+)-[0-9a-f]{8}-old$/.exec(folder)?.[1] ?? null;
}
