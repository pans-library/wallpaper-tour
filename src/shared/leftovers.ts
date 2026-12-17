/**
 * Half-written job folders: the `.tmp-*` folders tile and export jobs build in, left behind
 * when a job is stopped before it finishes. Node only. Used by the server's startup sweep and by
 * `npm run doctor -- --fix`.
 *
 * Most are partial builds and are removed. One kind is not: a rebuild moves the old cache or
 * export aside to `.tmp-<name>-<8 hex>-old`, then moves the new one in. Stopped between those
 * two renames, the folder moved aside is the only copy, so it is moved back instead.
 */
import { readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { asideName } from './tiles/cache.ts';
import type { Workspace } from './workspace.ts';

export interface Leftover {
  /** Absolute path. */
  dir: string;
  /** The folder's own name, `.tmp-…`. */
  name: string;
  bytes: number;
}

export interface CleanResult {
  removed: Leftover[];
  /** Folders moved back into place, with the name they were given. */
  restored: (Leftover & { to: string })[];
}

/** Every `.tmp-*` folder directly in `tiles/` and `exports/`, with its size. */
export async function findLeftovers(ws: Workspace): Promise<Leftover[]> {
  const found: Leftover[] = [];
  for (const parent of [ws.tiles, ws.exports]) {
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith('.tmp-')) {
        const dir = join(parent, entry.name);
        found.push({ dir, name: entry.name, bytes: await folderBytes(dir) });
      }
    }
  }
  return found.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

/**
 * Moves each folder a swap left aside back into place if its cache or export is missing, and
 * removes every other `.tmp-*` folder. Only safe when no job is running: a live job's folder
 * looks exactly like a leftover.
 */
export async function cleanLeftovers(ws: Workspace): Promise<CleanResult> {
  const result: CleanResult = { removed: [], restored: [] };
  for (const l of await findLeftovers(ws)) {
    const to = asideName(l.name);
    const target = to === null ? null : join(dirname(l.dir), to);
    if (to !== null && target !== null && !(await exists(target))) {
      await rename(l.dir, target);
      result.restored.push({ ...l, to });
    } else {
      await rm(l.dir, { recursive: true, force: true });
      result.removed.push(l);
    }
  }
  return result;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/** Total size of the files under `dir`; 0 if it can't be read. */
export async function folderBytes(dir: string): Promise<number> {
  let bytes = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile()) bytes += (await stat(join(e.parentPath, e.name)).catch(() => null))?.size ?? 0;
  }
  return bytes;
}
