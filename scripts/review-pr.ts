/**
 * Review a pull request by running it: `npm run review -- <PR number>`.
 *
 * Fetches the PR's head commit into its own folder next to this checkout
 * (`../wallpaper-tour-review/pr-<n>/`, a git worktree), installs dependencies when its lock file
 * changed, builds the web app and starts the server on a free port. This checkout, its branch and
 * its node_modules are left alone. Run it again to pick up new commits; `--clean <n>` removes the
 * folder, and `--clean all` removes every PR's folder.
 *
 * The PR runs on its own workspace (`workspace/` inside that folder): `sources/` and `tiles/` are
 * links to this checkout's workspace, so big images and their caches are reused, while `tours/`
 * is a copy, so the PR can't change the real tours. `--workspace <dir>` uses a folder as it is.
 *
 * Options: --port <n> (default: the first free port from 4317), --workspace <dir>,
 * --no-start (prepare and build only), --clean <n> | --clean all.
 *
 * A developer tool, so its messages are plain English rather than strings in locales/en.json.
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';

export const DEFAULT_PORT = 4317;

export interface ReviewArgs {
  /** A PR number, or `all` with `--clean`. */
  pr: number | 'all';
  port: number | null;
  workspace: string | null;
  start: boolean;
  clean: boolean;
}

export class UsageError extends Error {}

export const USAGE = `Usage:
  npm run review -- <PR number> [--port <n>] [--workspace <dir>] [--no-start]
  npm run review -- --clean <PR number>
  npm run review -- --clean all`;

export function parseArgs(argv: readonly string[]): ReviewArgs {
  const args: ReviewArgs = { pr: 0, port: null, workspace: null, start: true, clean: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new UsageError(`${arg} needs a value.`);
      return next;
    };
    if (arg === '--port') {
      const port = Number(value());
      if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
        throw new UsageError('--port takes a number from 1024 to 65535.');
      }
      args.port = port;
    } else if (arg === '--workspace') args.workspace = resolve(value());
    else if (arg === '--no-start') args.start = false;
    else if (arg === '--clean') args.clean = true;
    else if (/^#?\d+$/.test(arg) && args.pr === 0) args.pr = Number(arg.replace('#', ''));
    else if (arg === 'all' && args.pr === 0) args.pr = 'all';
    else throw new UsageError(`Unknown argument: ${arg}`);
  }
  if (args.pr === 'all' && !args.clean) throw new UsageError('`all` only goes with --clean.');
  if (args.pr === 0) throw new UsageError('Give a pull request number.');
  return args;
}

/** Where the PR folders go: next to the main checkout, never inside it. */
export function reviewRoot(mainCheckout: string, env = process.env): string {
  return resolve(env.REVIEW_DIR ?? join(dirname(mainCheckout), `${basename(mainCheckout)}-review`));
}

/** A PR's review folder. */
export function reviewDir(mainCheckout: string, pr: number, env = process.env): string {
  return join(reviewRoot(mainCheckout, env), `pr-${pr}`);
}

/** Every PR folder in the review root (`pr-<n>`), for `--clean all`. Nothing else is touched. */
export function reviewFolders(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^pr-\d+$/.test(e.name))
    .map((e) => join(root, e.name))
    .sort();
}

/** Removes a PR folder, unlinking the shared workspace folders first. */
function removeReview(dir: string, here: string) {
  // Unlink the shared folders first, so removing the worktree can't reach the real workspace.
  for (const shared of ['sources', 'tiles']) {
    const link = join(dir, 'workspace', shared);
    if (existsSync(link) && lstatSync(link).isSymbolicLink()) unlinkSync(link);
  }
  run('git', ['worktree', 'remove', '--force', dir], here);
  console.log(`Removed ${dir}.`);
}

function basename(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? path;
}

/** The first port from `from` that `isFree` accepts. */
export async function pickPort(
  from: number,
  isFree: (port: number) => Promise<boolean>,
  tries = 50,
): Promise<number> {
  for (let port = from; port < from + tries; port++) {
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port from ${from} to ${from + tries - 1}. Pass one with --port.`);
}

export function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
  });
}

/** True when `node_modules` was installed from a different package-lock.json. */
export function needsInstall(dir: string): boolean {
  const stamp = join(dir, 'node_modules', '.review-lock');
  if (!existsSync(stamp)) return true;
  return readFileSync(stamp, 'utf8') !== lockHash(dir);
}

function lockHash(dir: string): string {
  return createHash('sha256')
    .update(readFileSync(join(dir, 'package-lock.json')))
    .digest('hex');
}

/**
 * The PR's own workspace inside its folder: sources and tile caches linked from the main
 * checkout's workspace, tours copied once.
 */
export function prepareWorkspace(dir: string, mainWorkspace: string): string {
  const ws = join(dir, 'workspace');
  mkdirSync(ws, { recursive: true });
  for (const shared of ['sources', 'tiles']) {
    const link = join(ws, shared);
    const target = join(mainWorkspace, shared);
    mkdirSync(target, { recursive: true });
    if (!existsSync(link)) symlinkSync(target, link, 'dir');
  }
  const tours = join(ws, 'tours');
  if (!existsSync(tours)) {
    const real = join(mainWorkspace, 'tours');
    if (existsSync(real)) cpSync(real, tours, { recursive: true });
    else mkdirSync(tours);
  }
  return ws;
}

function run(cmd: string, args: string[], cwd: string, quiet = false): string {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'inherit'],
  }).trim();
}

function step(text: string) {
  console.log(`→ ${text}`);
}

function requireTool(cmd: string, name: string) {
  const found = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
  if (found.error || found.status !== 0) {
    throw new UsageError(
      `This needs ${name} (\`${cmd}\`), which wasn't found. See the README's Requirements.`,
    );
  }
}

async function main(argv: readonly string[]) {
  const args = parseArgs(argv);
  requireTool('git', 'Git');
  requireTool('gh', 'the GitHub CLI');

  const here = process.cwd();
  const commonDir = run(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    here,
    true,
  );
  const mainCheckout = dirname(commonDir);

  if (args.pr === 'all') {
    const root = reviewRoot(mainCheckout);
    const dirs = reviewFolders(root);
    if (dirs.length === 0) return console.log(`Nothing to remove: no PR folders in ${root}.`);
    for (const dir of dirs) removeReview(dir, here);
    return;
  }
  const dir = reviewDir(mainCheckout, args.pr);

  if (args.clean) {
    if (!existsSync(dir)) return console.log(`Nothing to remove: ${dir} doesn't exist.`);
    return removeReview(dir, here);
  }

  step(`Looking up PR #${args.pr}`);
  const pr = JSON.parse(
    run(
      'gh',
      ['pr', 'view', String(args.pr), '--json', 'number,title,url,headRefName,headRefOid,state'],
      here,
      true,
    ),
  ) as { title: string; url: string; headRefName: string; headRefOid: string; state: string };
  console.log(`  ${pr.title}\n  ${pr.url} (${pr.headRefName}, ${pr.state.toLowerCase()})`);

  step('Fetching its head commit');
  run('git', ['fetch', '--quiet', 'origin', `pull/${args.pr}/head`], here);
  const commit = run('git', ['rev-parse', 'FETCH_HEAD'], here, true);

  if (existsSync(dir)) {
    const changes = run('git', ['status', '--porcelain', '--untracked-files=no'], dir, true);
    if (changes) {
      throw new UsageError(
        `${dir} has local changes, so it wasn't updated. Commit or discard them, or remove the folder with --clean ${args.pr}.`,
      );
    }
    step(`Updating ${dir} to ${commit.slice(0, 7)}`);
    run('git', ['checkout', '--quiet', '--detach', commit], dir);
  } else {
    step(`Checking it out in ${dir}`);
    mkdirSync(dirname(dir), { recursive: true });
    run('git', ['worktree', 'add', '--quiet', '--detach', dir, commit], here);
  }

  if (needsInstall(dir)) {
    step('Installing dependencies (npm ci)');
    run('npm', ['ci', '--no-audit', '--no-fund'], dir);
    writeFileSync(join(dir, 'node_modules', '.review-lock'), lockHash(dir));
  }

  step('Building the web app');
  run('npm', ['run', '--silent', 'build'], dir);

  const workspace =
    args.workspace ??
    prepareWorkspace(
      dir,
      process.env.WORKSPACE ? resolve(process.env.WORKSPACE) : join(mainCheckout, 'workspace'),
    );
  const port = args.port ?? (await pickPort(DEFAULT_PORT, portIsFree));
  const url = `http://127.0.0.1:${port}/`;

  if (!args.start) {
    console.log(
      `\nReady. Start it with: cd ${dir} && WORKSPACE=${workspace} PORT=${port} npm start`,
    );
    return;
  }
  console.log(`\nPR #${args.pr} at ${commit.slice(0, 7)}, workspace ${workspace}`);
  console.log(`Open ${url}  (Ctrl-C stops the server)\n`);
  const server = spawn(process.execPath, ['src/server/index.ts'], {
    cwd: dir,
    stdio: 'inherit',
    env: { ...process.env, WORKSPACE: workspace, PORT: String(port) },
  });
  const stop = () => server.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof UsageError ? `${err.message}\n\n${USAGE}` : err);
    process.exit(err instanceof UsageError ? 2 : 1);
  });
}
