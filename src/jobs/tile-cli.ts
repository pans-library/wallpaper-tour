/**
 * The tile command. Runs the same code as the app's tile job.
 *   npm run tile -- <source>
 *   npm run tile -- --list
 *   npm run tile -- --prune [--dry-run]
 *   npm run tile -- --verify <source>
 * `<source>` is workspace-relative (`sources/orion/a.tif`) or a path to a file inside the workspace.
 * See docs/design.md, "Tile cache as a separate build step".
 */
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatBytes, formatDuration } from '../shared/format.ts';
import { createI18n } from '../shared/i18n.ts';
import {
  cachesInUse,
  listCaches,
  listTours,
  prunable,
  removeCaches,
  sha256File,
} from '../shared/tiles/inventory.ts';
import { startSettings } from '../shared/settings.ts';
import {
  ensureWorkspace,
  isInside,
  resolveInWorkspace,
  toWorkspacePath,
  type Workspace,
} from '../shared/workspace.ts';
import { buildTileCache, TileJobError } from './tile.ts';

type T = Awaited<ReturnType<typeof createI18n>>['t'];

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Rewrites the current line (progress); falls back to `out`. */
  status?: (line: string) => void;
}

/** Turns a command-line path into a workspace-relative one. */
export function toSourcePath(ws: Workspace, arg: string, cwd = process.cwd()): string {
  const fromCwd = resolve(cwd, arg);
  if (isInside(ws.root, fromCwd) && fromCwd !== ws.root) return toWorkspacePath(ws, fromCwd);
  return arg;
}

/** Runs the command; returns the exit code. */
export async function main(argv: string[], io: Io, ws: Workspace): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      list: { type: 'boolean' },
      prune: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      verify: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const { t } = await createI18n();
  await ensureWorkspace(ws);

  if (values.help) {
    io.out(t('cli.tile.usage', { workspace: ws.root }));
    return 0;
  }
  if (values.list) return list(ws, t, io);
  if (values.prune) return prune(ws, t, io, values['dry-run'] === true);

  const arg = positionals[0];
  if (!arg) {
    io.err(t('cli.tile.error.noSource'));
    io.err(t('cli.tile.usage', { workspace: ws.root }));
    return 2;
  }
  const sourcePath = toSourcePath(ws, arg);
  try {
    return values.verify ? await verify(ws, sourcePath, t, io) : await build(ws, sourcePath, t, io);
  } catch (err) {
    if (err instanceof TileJobError) {
      io.err(
        t(`cli.tile.error.${err.code}`, {
          path: sourcePath,
          workspace: ws.root,
          detail: err.message,
        }),
      );
      return 1;
    }
    throw err;
  }
}

async function build(ws: Workspace, sourcePath: string, t: T, io: Io): Promise<number> {
  const started = Date.now();
  const { manifest } = await buildTileCache({
    workspace: ws,
    sourcePath,
    onProgress: ({ done, total }) =>
      (io.status ?? io.out)(
        t('cli.tile.progress', {
          percent: total ? done / total : 0,
          done,
          total,
          elapsed: formatDuration((Date.now() - started) / 1000),
        }),
      ),
  });
  io.out(
    t('cli.tile.built', {
      name: manifest.source.path,
      files: manifest.build.files,
      size: formatBytes(manifest.build.bytes),
      duration: formatDuration(manifest.build.seconds),
    }),
  );
  return 0;
}

async function list(ws: Workspace, t: T, io: Io): Promise<number> {
  const caches = await listCaches(ws);
  if (caches.length === 0) {
    io.out(t('cli.tile.list.empty', { folder: ws.tiles }));
    return 0;
  }
  const rows = [
    ['name', 'source', 'size', 'built', 'state'].map((h) => t(`cli.tile.list.header.${h}`)),
    ...caches.map((c) => [
      c.name,
      c.manifest?.source.path ?? '',
      formatBytes(c.bytes),
      c.manifest?.build.finishedAt.slice(0, 10) ?? '',
      t(`cli.tile.state.${c.state}`),
    ]),
  ];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  for (const r of rows)
    io.out(
      r
        .map((cell, i) => cell.padEnd(widths[i]!))
        .join('  ')
        .trimEnd(),
    );
  const total = caches.reduce((n, c) => n + c.bytes, 0);
  io.out(t('cli.tile.list.total', { count: caches.length, size: formatBytes(total) }));
  return 0;
}

async function prune(ws: Workspace, t: T, io: Io, dryRun: boolean): Promise<number> {
  const remove = prunable(await listCaches(ws), cachesInUse(await listTours(ws)));
  if (remove.length === 0) {
    io.out(t('cli.tile.prune.nothing'));
    return 0;
  }
  const key = dryRun ? 'cli.tile.prune.wouldRemove' : 'cli.tile.prune.removed';
  if (!dryRun) await removeCaches(ws, remove);
  for (const c of remove) io.out(t(key, { name: c.name, size: formatBytes(c.bytes) }));
  const size = formatBytes(remove.reduce((n, c) => n + c.bytes, 0));
  io.out(
    t(dryRun ? 'cli.tile.prune.dryRunSummary' : 'cli.tile.prune.summary', {
      count: remove.length,
      size,
    }),
  );
  return 0;
}

async function verify(ws: Workspace, sourcePath: string, t: T, io: Io): Promise<number> {
  const file = resolveInWorkspace(ws, sourcePath);
  if (!file) throw new TileJobError('outside-workspace', sourcePath);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new TileJobError('not-found', sourcePath);

  io.out(t('cli.tile.verify.hashing', { path: sourcePath, size: formatBytes(info.size) }));
  const hash = await sha256File(file);
  io.out(t('cli.tile.verify.hash', { hash }));

  const tours = (await listTours(ws)).filter(
    (x) => x.source.path === sourcePath && x.source.sha256,
  );
  if (tours.length === 0) {
    io.out(t('cli.tile.verify.noTour'));
    return 0;
  }
  let ok = true;
  for (const tour of tours) {
    if (tour.source.sha256 === hash) io.out(t('cli.tile.verify.match', { tour: tour.path }));
    else {
      ok = false;
      io.err(t('cli.tile.verify.mismatch', { tour: tour.path, expected: tour.source.sha256 }));
    }
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tty = process.stdout.isTTY;
  let last = 0;
  const { workspace } = await startSettings();
  const io: Io = {
    out: (line) => {
      if (tty && last) process.stdout.write('\n');
      last = 0;
      console.log(line);
    },
    err: (line) => console.error(line),
    status: (line) => {
      const now = Date.now();
      if (now - last < 1000) return;
      if (tty) process.stdout.write(`\r\x1b[2K${line}`);
      else console.log(line);
      last = now;
    },
  };
  process.exitCode = await main(process.argv.slice(2), io, workspace);
}
