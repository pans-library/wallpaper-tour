/**
 * Doctor: checks the environment and the workspace at any time. `npm run doctor` prints the
 * results, `scripts/setup` runs them before the first tile build. See docs/design.md,
 * "Documentation and setup".
 *
 * Each check returns a status and a message key (`cli.doctor.<key>` in locales/en.json) with
 * its values, so the CLI words it and a future UI can too. `fail` means the app won't work
 * until it's fixed; `warn` is worth knowing but doesn't stop anything.
 *
 * sharp is loaded lazily: if its native library is missing, that is itself a finding, not a
 * crash before the first check.
 */
import { execFile } from 'node:child_process';
import { access, readdir, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { estimateTileCache } from '../shared/estimates.ts';
import type { Workspace } from '../shared/workspace.ts';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface CheckResult {
  id: string;
  status: CheckStatus;
  /** Message key under `cli.doctor.`. */
  key: string;
  params: Record<string, string | number>;
}

/** The oldest Node major the app runs on (package.json `engines`, .nvmrc). */
export const REQUIRED_NODE_MAJOR = 26;

export interface DoctorOptions {
  workspace: Workspace;
  /** For tests: the Node version to judge. */
  nodeVersion?: string;
  /** For tests: where to look for wallpapper. */
  findWallpapper?: () => Promise<string | null>;
}

export async function runChecks(options: DoctorOptions): Promise<CheckResult[]> {
  const { workspace: ws } = options;
  const results: CheckResult[] = [checkNode(options.nodeVersion ?? process.versions.node)];

  const sharpCheck = await checkSharp();
  results.push(sharpCheck);
  results.push(await checkWorkspace(ws));
  // Everything below reads images or caches, which needs sharp.
  if (sharpCheck.status !== 'fail') {
    results.push(...(await checkDisk(ws)));
    results.push(...(await checkCaches(ws)));
    results.push(await checkTours(ws));
  }
  results.push(await checkWallpapper(options.findWallpapper ?? findWallpapper));
  return results;
}

export function checkNode(version: string): CheckResult {
  const major = Number(version.split('.')[0]);
  return major >= REQUIRED_NODE_MAJOR
    ? { id: 'node', status: 'ok', key: 'node.ok', params: { version } }
    : {
        id: 'node',
        status: 'fail',
        key: 'node.fail',
        params: { version, required: REQUIRED_NODE_MAJOR },
      };
}

async function checkSharp(): Promise<CheckResult> {
  try {
    const { default: sharp } = await import('sharp');
    return {
      id: 'sharp',
      status: 'ok',
      key: 'sharp.ok',
      params: { sharp: sharp.versions.sharp ?? '', vips: sharp.versions.vips },
    };
  } catch (err) {
    return {
      id: 'sharp',
      status: 'fail',
      key: 'sharp.fail',
      params: { detail: (err as Error).message },
    };
  }
}

async function checkWorkspace(ws: Workspace): Promise<CheckResult> {
  const probe = join(ws.root, `.doctor-${process.pid}`);
  try {
    await access(ws.root, constants.W_OK);
    await writeFile(probe, '');
    await rm(probe, { force: true });
    return { id: 'workspace', status: 'ok', key: 'workspace.ok', params: { path: ws.root } };
  } catch (err) {
    return {
      id: 'workspace',
      status: 'fail',
      key: 'workspace.fail',
      params: { path: ws.root, detail: (err as Error).message },
    };
  }
}

/** Free space on the workspace's disk. */
export async function freeBytes(path: string): Promise<number> {
  const s = await statfs(path);
  return s.bavail * s.bsize;
}

/** Sources with no finished tile cache, and what tiling them is expected to take on disk. */
export async function untiledSources(ws: Workspace) {
  const { listSources } = await import('../server/library.ts');
  const untiled = (await listSources(ws)).filter(
    (s) => s.width && s.height && s.cache?.status === 'none',
  );
  return untiled.map((s) => ({
    path: s.path,
    width: s.width!,
    height: s.height!,
    needed: estimateTileCache({ width: s.width!, height: s.height! }),
  }));
}

async function checkDisk(ws: Workspace): Promise<CheckResult[]> {
  const free = await freeBytes(ws.root);
  const untiled = await untiledSources(ws);
  const needed = untiled.reduce((n, s) => n + s.needed, 0);
  const disk: CheckResult =
    needed > free
      ? {
          id: 'disk',
          status: 'warn',
          key: 'disk.warn',
          params: { free, needed, count: untiled.length },
        }
      : { id: 'disk', status: 'ok', key: 'disk.ok', params: { free } };
  // Cache sizes come from their manifests: a big cache is tens of thousands of files.
  const { listCaches } = await import('../shared/tiles/inventory.ts');
  const tiles = (await listCaches(ws)).reduce((n, c) => n + c.bytes, 0);
  const usage: CheckResult = {
    id: 'usage',
    status: 'ok',
    key: 'usage',
    params: { tiles, exports: await folderBytes(ws.exports) },
  };
  return [disk, usage];
}

/** Half-written folders: the tiler's and exporter's temporary folders left by a stopped job. */
export async function halfWritten(
  ws: Workspace,
): Promise<{ dir: string; name: string; bytes: number }[]> {
  const found = [];
  for (const parent of [ws.tiles, ws.exports]) {
    for (const entry of await readdir(parent, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && entry.name.startsWith('.tmp-')) {
        const dir = join(parent, entry.name);
        found.push({ dir, name: entry.name, bytes: await folderBytes(dir) });
      }
    }
  }
  return found;
}

async function checkCaches(ws: Workspace): Promise<CheckResult[]> {
  const { listCaches } = await import('../shared/tiles/inventory.ts');
  const caches = (await listCaches(ws)).filter((c) => !c.name.startsWith('.tmp-'));
  const count = (state: string) => caches.filter((c) => c.state === state).length;
  const results: CheckResult[] = [];
  const ready = count('ready');
  if (ready === caches.length) {
    results.push({ id: 'caches', status: 'ok', key: 'caches.ok', params: { count: ready } });
  }
  for (const [state, key] of [
    ['stale', 'caches.stale'],
    ['source-changed', 'caches.sourceChanged'],
    ['source-missing', 'caches.sourceMissing'],
    ['half-written', 'caches.noManifest'],
  ] as const) {
    const n = count(state);
    if (n > 0) results.push({ id: `caches.${state}`, status: 'warn', key, params: { count: n } });
  }
  const leftovers = await halfWritten(ws);
  if (leftovers.length > 0) {
    results.push({
      id: 'half-written',
      status: 'warn',
      key: 'halfWritten',
      params: { count: leftovers.length, size: leftovers.reduce((n, l) => n + l.bytes, 0) },
    });
  }
  return results;
}

async function checkTours(ws: Workspace): Promise<CheckResult> {
  const { listProjects } = await import('../shared/tour/store.ts');
  const tours = await listProjects(ws);
  const invalid = tours.filter((t) => !t.valid).map((t) => t.slug);
  return invalid.length > 0
    ? {
        id: 'tours',
        status: 'warn',
        key: 'tours.invalid',
        params: { count: invalid.length, names: invalid.join(', ') },
      }
    : { id: 'tours', status: 'ok', key: 'tours.ok', params: { count: tours.length } };
}

async function findWallpapper(): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/which', ['wallpapper']);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function checkWallpapper(find: () => Promise<string | null>): Promise<CheckResult> {
  const path = await find();
  return path
    ? { id: 'wallpapper', status: 'ok', key: 'wallpapper.ok', params: { path } }
    : { id: 'wallpapper', status: 'warn', key: 'wallpapper.missing', params: {} };
}

/** Removes the half-written folders `halfWritten` finds; nothing else. */
export async function removeHalfWritten(ws: Workspace) {
  const leftovers = await halfWritten(ws);
  for (const l of leftovers) await rm(l.dir, { recursive: true, force: true });
  return leftovers;
}

async function folderBytes(dir: string): Promise<number> {
  let bytes = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile()) bytes += (await stat(join(e.parentPath, e.name)).catch(() => null))?.size ?? 0;
  }
  return bytes;
}
