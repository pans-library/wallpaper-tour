/**
 * Clearing one cache from `tiles/`. Node only.
 *
 * The tile route serves a cache from its folder, or from the folder a rebuild has moved aside
 * (`asideDir`). Both are renamed out of its reach before anything is deleted: a tile already
 * open keeps streaming from its file handle, and every request after the rename gets a 404.
 *
 * A rebuild's swap is two renames inside a tile job. `busy` says whether one may be running for
 * this cache; it is asked, and the renames done, in one synchronous step, so no job can start
 * (jobs start on the event loop) between the answer and the renames.
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Workspace } from '../workspace.ts';
import { isAsideOf } from './cache.ts';

export type ClearResult = 'cleared' | 'busy' | 'missing';

/** A name `tiles/<name>` can only mean a folder directly inside `tiles/`, never a dotfolder. */
export function isCacheName(name: string): boolean {
  return name !== '' && !name.startsWith('.') && !/[/\\\0]/.test(name);
}

/**
 * Removes the cache `name` and any copy of it a rebuild moved aside. Never looks outside
 * `tiles/`, so the source image is never touched. Leftover `.tmp-*` build folders are left to
 * `prune`, which lists them as half-written.
 */
export async function clearCache(
  ws: Workspace,
  name: string,
  busy: () => boolean,
): Promise<ClearResult> {
  if (!isCacheName(name)) return 'missing';

  // From here to the last rename nothing awaits.
  if (busy()) return 'busy';
  let folders: string[];
  try {
    folders = readdirSync(ws.tiles);
  } catch {
    return 'missing';
  }
  const targets = folders.filter((f) => f === name || isAsideOf(f, name));
  // `.tmp-` with a suffix the tile route never reads (it only reads `-old`), so a clear cut
  // short by a crash is cleaned up like any half-written build.
  const trash = join(ws.tiles, `.tmp-${name}-${randomBytes(4).toString('hex')}-clear`);
  const moved: string[] = [];
  for (const [i, folder] of targets.entries()) {
    const to = `${trash}-${i}`;
    try {
      renameSync(join(ws.tiles, folder), to);
      moved.push(to);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  if (moved.length === 0) return 'missing';

  await Promise.all(moved.map((dir) => rm(dir, { recursive: true, force: true })));
  return 'cleared';
}
