/**
 * The Library: source images under the workspace's `sources/` folder, at any depth.
 * See docs/design.md, "Job runner and the user workflow".
 */
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import { cacheDir, cacheName, cacheStatus, type CacheStatus } from '../shared/tiles/cache.ts';
import { toWorkspacePath, type Workspace } from '../shared/workspace.ts';

/** File types sharp's prebuilt libvips reads that a NASA-style source comes in. */
export const SOURCE_EXTENSIONS = new Set(['.tif', '.tiff', '.jpg', '.jpeg', '.png', '.webp']);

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
  cache: { name: string; status: CacheStatus } | null;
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
  const cache =
    width && height
      ? {
          name: cacheName(path, width, height),
          status: await cacheStatus(cacheDir(ws, path, width, height)),
        }
      : null;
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
