/**
 * The Node half of `scripts/setup`, run after the bash half has checked for Node and installed
 * dependencies. See docs/design.md, "Documentation and setup".
 *   scripts/setup [source]
 * 1. Runs the doctor checks; stops on a problem.
 * 2. Picks the source to tile: the one given, or the only source without a tile cache.
 * 3. Checks free disk space against the cache size estimate.
 * 4. Runs the first tile build with progress (the same code as `npm run tile`).
 * 5. Says how to start the app.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatBytes } from '../shared/format.ts';
import { createI18n } from '../shared/i18n.ts';
import { startSettings } from '../shared/settings.ts';
import { ensureWorkspace, type Workspace } from '../shared/workspace.ts';
import { printChecks } from './doctor-cli.ts';
import { freeBytes, runChecks, untiledSources, type DoctorOptions } from './doctor.ts';
import { main as tileMain, toSourcePath } from './tile-cli.ts';

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  status?: (line: string) => void;
}

export async function main(
  argv: string[],
  io: Io,
  ws: Workspace,
  options: Omit<DoctorOptions, 'workspace'> = {},
): Promise<number> {
  const { t } = await createI18n();
  await ensureWorkspace(ws);

  io.out(t('cli.setup.checking'));
  io.out('');
  if (printChecks(t, await runChecks({ workspace: ws, ...options }), io.out) > 0) return 1;
  io.out('');

  const untiled = await untiledSources(ws);
  const arg = argv[0];
  let choice;
  if (arg) {
    const path = toSourcePath(ws, arg);
    choice = untiled.find((s) => s.path === path);
    if (!choice) {
      // Already tiled, or not a source: the tile command says which.
      return tileMain([arg], io, ws);
    }
  } else if (untiled.length === 1) {
    choice = untiled[0]!;
  } else if (untiled.length === 0) {
    const { listSources } = await import('../server/library.ts');
    const any = (await listSources(ws)).length > 0;
    io.out(any ? t('cli.setup.allTiled') : t('cli.setup.noSources', { folder: ws.sources }));
    if (any) io.out(t('cli.setup.next'));
    return 0;
  } else {
    io.out(t('cli.setup.choose', { list: untiled.map((s) => `  ${s.path}`).join('\n') }));
    return 2;
  }

  const free = await freeBytes(ws.root);
  const params = {
    path: choice.path,
    width: choice.width,
    height: choice.height,
    needed: formatBytes(choice.needed),
    free: formatBytes(free),
  };
  if (choice.needed > free) {
    io.err(t('cli.setup.notEnoughDisk', params));
    return 1;
  }
  io.out(t('cli.setup.tiling', params));
  const code = await tileMain([choice.path], io, ws);
  if (code === 0) {
    io.out('');
    io.out(t('cli.setup.next'));
  }
  return code;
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
