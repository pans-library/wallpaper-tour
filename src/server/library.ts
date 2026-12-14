/**
 * The Library: source images under the workspace's `sources/` folder, at any depth.
 * See docs/design.md, "Job runner and the user workflow".
 */
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import { cacheDir, cacheName, DZI_FILE } from '../shared/tiles/cache.ts';
import { checkCache, type CacheCheckReason, type CacheCheckStatus } from '../shared/tiles/check.ts';
import { readManifest } from '../shared/tiles/inventory.ts';
import { toWorkspacePath, type Workspace } from '../shared/workspace.ts';

/** File types sharp's prebuilt libvips reads that a NASA-style source comes in. */
export const SOURCE_EXTENSIONS = new Set(['.tif', '.tiff', '.jpg', '.jpeg', '.png', '.webp']);

export interface LibraryCache {
  name: string;
  /**
   * `none`: no finished cache, so opening the source starts a tile job. `ready` and `stale`
   * can be viewed (`stale` offers a rebuild); `source-changed` needs a rebuild first.
   */
  status: 'none' | CacheCheckStatus;
  reasons: CacheCheckReason[];
  /** Where OpenSeadragon loads the pyramid from; null without a finished cache. */
  dzi: string | null;
}

/** URL path of a cache's `.dzi`, as the server serves it. */
export function dziUrl(name: string): string {
  return `/tiles/${encodeURIComponent(name)}/${DZI_FILE}`;
}

export interface LibrarySource {
  /** Workspace-relative, `/`-separated: the form `tour.json`'s `source.path` uses. */
  path: string;
  fileSize: number;
  /** ISO 8601. */
  modified: string;
  /** Null when the file's header can't be read. */
  width: number | null;
  height: number | null;
  format: string | null;
  /** Null when the pixel size is unknown. */
  cache: LibraryCache | null;
}

/** Lists every source image under `sources/`, sorted by path. Reads headers only. */
export async function listSources(ws: Workspace): Promise<LibrarySource[]> {
  const files = await findImages(ws.sources);
  const sources = await Promise.all(files.map((file) => describe(ws, file)));
  return sources.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Walks `dir`, following symlinks (a 5 GB source is often linked in, not copied). */
async function findImages(dir: string, seen = new Set<string>()): Promise<string[]> {
  let entries: Dirent[];
  try {
    const real = await realpath(dir);
    if (seen.has(real)) return [];
    seen.add(real);
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      const target = await stat(full).catch(() => null);
      isDir = target?.isDirectory() ?? false;
      isFile = target?.isFile() ?? false;
    }
    if (isDir) found.push(...(await findImages(full, seen)));
    else if (isFile && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) found.push(full);
  }
  return found;
}

async function describe(ws: Workspace, file: string): Promise<LibrarySource> {
  const path = toWorkspacePath(ws, file);
  const info = await stat(file);
  let width: number | null = null;
  let height: number | null = null;
  let format: string | null = null;
  try {
    // Sources are far past sharp's default pixel limit; metadata reads only the header.
    const meta = await sharp(file, { limitInputPixels: false }).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    format = meta.format ?? null;
  } catch {
    // Not an image sharp can read: listed, with no pixel size and no cache.
  }
  const cache = width && height ? await describeCache(ws, path, width, height, info.size) : null;
  return {
    path,
    fileSize: info.size,
    modified: info.mtime.toISOString(),
    width,
    height,
    format,
    cache,
  };
}

async function describeCache(
  ws: Workspace,
  path: string,
  width: number,
  height: number,
  fileSize: number,
): Promise<LibraryCache> {
  const name = cacheName(path, width, height);
  const manifest = await readManifest(cacheDir(ws, path, width, height));
  if (!manifest) return { name, status: 'none', reasons: [], dzi: null };
  const { status, reasons } = checkCache(manifest, { width, height, fileSize });
  return { name, status, reasons, dzi: dziUrl(name) };
}
