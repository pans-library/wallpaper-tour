/**
 * npm run doctor [-- --fix]
 * Prints each check from `runChecks` with ✓ (ok), ! (warning) or ✗ (problem). Exits 1 if any
 * check failed. `--fix` removes half-written folders left by stopped tile and export jobs,
 * and nothing else; a cache or export a rebuild moved aside and never put back is restored. It
 * does nothing while the server reports a running job, whose folder looks just like a leftover.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatBytes } from '../shared/format.ts';
import { createI18n } from '../shared/i18n.ts';
import { startSettings, type Settings } from '../shared/settings.ts';
import { ensureWorkspace } from '../shared/workspace.ts';
import { removeHalfWritten, runChecks, type CheckResult, type DoctorOptions } from './doctor.ts';

type T = Awaited<ReturnType<typeof createI18n>>['t'];

/** Params that are sizes in bytes, shown as "1.2 GB". */
const BYTE_PARAMS = new Set(['free', 'needed', 'size', 'tiles', 'exports']);
const MARK = { ok: '✓', warn: '!', fail: '✗' } as const;

/** One check as a printed line. */
export function formatCheck(t: T, check: CheckResult): string {
  const params = Object.fromEntries(
    Object.entries(check.params).map(([k, v]) => [
      k,
      BYTE_PARAMS.has(k) && typeof v === 'number' ? formatBytes(v) : v,
    ]),
  );
  return `${MARK[check.status]} ${t(`cli.doctor.${check.key}`, params)}`;
}

/** Prints the checks and a summary line; returns how many failed. */
export function printChecks(t: T, checks: CheckResult[], out: (line: string) => void): number {
  for (const c of checks) out(formatCheck(t, c));
  const fails = checks.filter((c) => c.status === 'fail').length;
  const warns = checks.filter((c) => c.status === 'warn').length;
  out('');
  if (fails > 0) out(t('cli.doctor.summary.fail', { count: fails }));
  else if (warns > 0) out(t('cli.doctor.summary.warn', { count: warns }));
  else out(t('cli.doctor.summary.ok'));
  return fails;
}

export async function main(
  argv: string[],
  out: (line: string) => void,
  { workspace, port }: Pick<Settings, 'workspace' | 'port'>,
  options: Omit<DoctorOptions, 'workspace'> & {
    /** For tests: whether the server is running a job. */
    jobRunning?: () => Promise<boolean>;
  } = {},
): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { fix: { type: 'boolean' } } });
  const { t } = await createI18n();
  await ensureWorkspace(workspace);
  out(t('cli.doctor.title', { workspace: workspace.root }));
  out('');
  if (values.fix) {
    const jobRunning = options.jobRunning ?? (() => serverJobRunning(port));
    if (await jobRunning()) {
      out(t('cli.doctor.fixBusy'));
    } else {
      const { removed, restored } = await removeHalfWritten(workspace);
      for (const l of restored) out(t('cli.doctor.restored', { name: l.name, to: l.to }));
      for (const l of removed) {
        out(t('cli.doctor.fixed', { name: l.name, size: formatBytes(l.bytes) }));
      }
    }
  }
  const fails = printChecks(t, await runChecks({ workspace, ...options }), out);
  return fails > 0 ? 1 : 0;
}

/**
 * Whether the server on this Mac reports a running job. No server answering means nothing is
 * running: jobs are the server's child processes and stop with it.
 */
export async function serverJobRunning(port: number): Promise<boolean> {
  try {
    // Loaded here so a broken install still gets every other check.
    const { HOST } = await import('../server/app.ts');
    const res = await fetch(`http://${HOST}:${port}/api/jobs`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { running?: unknown };
    return Boolean(body.running);
  } catch {
    return false;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(
    process.argv.slice(2),
    (line) => console.log(line),
    await startSettings(),
  );
}
