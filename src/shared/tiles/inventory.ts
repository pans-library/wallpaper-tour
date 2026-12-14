/**
 * What's in `tiles/`: finished caches, half-written leftovers, and which caches tours use.
 * Shared by `npm run tile -- --list / --prune / --verify`, `doctor` and the server. Node only.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MANIFEST_FILE, cacheName } from './cache.ts';
import { checkCache, readPixelSize, type CacheCheckReason } from './check.ts';
import type { TileManifest } from './manifest.ts';
import { resolveInWorkspace, toWorkspacePath, type Workspace } from '../workspace.ts';

/**
 * - `ready`: finished, the source matches, and it was built with today's settings and versions.
 * - `stale`: the source matches, but the tile settings or sharp/libvips versions have changed
 *   since. Still usable; a rebuild is offered.
 * - `source-changed`: the source's pixel size or file size differs from the manifest.
 * - `source-missing`: the source file is gone.
 * - `half-written`: a temporary folder from a build that didn't finish, or a folder with no
 *   manifest. Never served; safe to remove.
 */
export type CacheState = 'ready' | 'stale' | 'source-changed' | 'source-missing' | 'half-written';

export interface CacheEntry {
  name: string;
  dir: string;
  state: CacheState;
  /** Null when half-written. */
  manifest: TileManifest | null;
  /** What differs, when `stale` or `source-changed`. */
  reasons: CacheCheckReason[];
  /** On-disk size: the manifest's figure, or measured for half-written folders. */
  bytes: number;
}

/** Every folder in `tiles/`, sorted by name. */
export async function listCaches(ws: Workspace): Promise<CacheEntry[]> {
  const entries = await readdir(ws.tiles, { withFileTypes: true }).catch(() => []);
  const caches: CacheEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = join(ws.tiles, entry.name);
    const manifest = entry.name.startsWith('.') ? null : await readManifest(dir);
    if (!manifest) {
      caches.push({
        name: entry.name,
        dir,
        state: 'half-written',
        manifest: null,
        reasons: [],
        bytes: await folderBytes(dir),
      });
      continue;
    }
    caches.push({
      name: entry.name,
      dir,
      ...(await sourceState(ws, manifest)),
      manifest,
      bytes: manifest.build.bytes,
    });
  }
  return caches.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Reads a cache's manifest; null if it's missing or not JSON. */
export async function readManifest(dir: string): Promise<TileManifest | null> {
  try {
    return JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8')) as TileManifest;
  } catch {
    return null;
  }
}

async function sourceState(
  ws: Workspace,
  manifest: TileManifest,
): Promise<{ state: CacheState; reasons: CacheCheckReason[] }> {
  const file = resolveInWorkspace(ws, manifest.source.path);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) return { state: 'source-missing', reasons: [] };
  const pixels = await readPixelSize(file);
  // Unreadable now: it can't be the image the tiles were cut from.
  const check = checkCache(manifest, {
    ...(pixels ?? { width: 0, height: 0 }),
    fileSize: info.size,
  });
  return { state: check.status, reasons: check.reasons };
}

async function folderBytes(dir: string): Promise<number> {
  let bytes = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile()) bytes += (await stat(join(e.parentPath, e.name)).catch(() => null))?.size ?? 0;
  }
  return bytes;
}

export interface TourRef {
  /** Workspace-relative path of the tour.json. */
  path: string;
  name: string;
  source: { path: string; width: number; height: number; sha256?: string };
}

/** Every `tour.json` under `tours/`, at any depth. Unreadable files are skipped. */
export async function listTours(ws: Workspace): Promise<TourRef[]> {
  const entries = await readdir(ws.tours, { withFileTypes: true, recursive: true }).catch(() => []);
  const tours: TourRef[] = [];
  for (const e of entries) {
    if (!e.isFile() || e.name !== 'tour.json') continue;
    const file = join(e.parentPath, e.name);
    try {
      const data = JSON.parse(await readFile(file, 'utf8')) as Partial<TourRef>;
      const s = data.source;
      if (typeof s?.path !== 'string' || !s.width || !s.height) continue;
      tours.push({
        path: toWorkspacePath(ws, file),
        name: typeof data.name === 'string' ? data.name : '',
        source: s,
      });
    } catch {
      // Not JSON: not a tour this can use.
    }
  }
  return tours.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Names of the caches some tour points at. */
export function cachesInUse(tours: readonly TourRef[]): Set<string> {
  return new Set(tours.map((t) => cacheName(t.source.path, t.source.width, t.source.height)));
}

/** The caches `prune` removes: half-written ones, and finished ones no tour uses. */
export function prunable(caches: readonly CacheEntry[], inUse: Set<string>): CacheEntry[] {
  return caches.filter((c) => c.state === 'half-written' || !inUse.has(c.name));
}

/** Removes caches. Only ever touches folders inside `tiles/`; sources and tours are never removed. */
export async function removeCaches(ws: Workspace, caches: readonly CacheEntry[]): Promise<void> {
  for (const c of caches) {
    if (join(ws.tiles, c.name) !== c.dir) throw new Error(`refusing to remove ${c.dir}`);
    await rm(c.dir, { recursive: true, force: true });
  }
}

/** SHA-256 of a file, streamed. Slow for multi-GB sources: only on request. */
export async function sha256File(
  file: string,
  onProgress?: (bytesRead: number) => void,
): Promise<string> {
  const hash = createHash('sha256');
  let read = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) {
    hash.update(chunk as Buffer);
    read += (chunk as Buffer).length;
    onProgress?.(read);
  }
  return hash.digest('hex');
}
