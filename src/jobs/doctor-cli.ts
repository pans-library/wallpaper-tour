/**
 * npm run doctor [-- --fix]
 * Prints each check from `runChecks` with ✓ (ok), ! (warning) or ✗ (problem). Exits 1 if any
 * check failed. `--fix` removes half-written folders left by stopped tile and export jobs,
 * and nothing else.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatBytes } from '../shared/format.ts';
import { createI18n } from '../shared/i18n.ts';
import { ensureWorkspace, resolveWorkspace } from '../shared/workspace.ts';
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
  env = process.env,
  options: Omit<DoctorOptions, 'workspace'> = {},
): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { fix: { type: 'boolean' } } });
  const { t } = await createI18n();
  const workspace = resolveWorkspace(env);
  await ensureWorkspace(workspace);
  out(t('cli.doctor.title', { workspace: workspace.root }));
  out('');
  if (values.fix) {
    for (const l of await removeHalfWritten(workspace)) {
      out(t('cli.doctor.fixed', { name: l.name, size: formatBytes(l.bytes) }));
    }
  }
  const fails = printChecks(t, await runChecks({ workspace, ...options }), out);
  return fails > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), (line) => console.log(line));
}
