/**
 * Cuts a release: checks it may ship, then creates and pushes the annotated tag.
 *   npm run release -- v0.0.4 --summary "OpenSeadragon viewer, …" [--commit <sha>] [--dry-run]
 * See docs/runbooks/releases.md for the whole workflow and why each check exists.
 *
 * Checks, all before anything is written:
 * - the version is vX.Y.Z and isn't tagged yet;
 * - the summary doesn't repeat the version or the milestone, which the tag message adds;
 * - the milestone whose title ends in "(vX.Y.Z)" is closed with no open issues;
 * - both CI workflows (ci, e2e) passed on the commit (default: origin/main);
 * - no string marked ⚑ in locales/strings-review.md is unreviewed (docs/design.md, "A release
 *   can't ship while any tagged string is still Draft or 'Changed since review'");
 * - THIRD_PARTY_NOTICES is up to date.
 * Then: `git tag -a vX.Y.Z <commit> -m "vX.Y.Z: <milestone> milestone (<summary>)"`, push,
 * confirm the tag on origin points at the commit, and create a draft GitHub release for it
 * with notes generated from the merged pull requests since the previous version. The draft is
 * published by hand, after adding the sample HEIC for minor and major releases.
 *
 * Normally run by the Release workflow (.github/workflows/release.yml), with the repository's
 * own token; locally it's useful with --dry-run.
 *
 * A maintainer tool, run by hand, so its messages are plain English rather than in
 * locales/en.json (like the other scripts here).
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = 'pans-library/wallpaper-tour';
const WORKFLOWS = ['ci', 'e2e'];

export const VERSION = /^v\d+\.\d+\.\d+$/;

/** "M1 Server (v0.0.3)" → "M1 Server". */
export function milestoneName(title: string): string {
  return title.replace(/\s*\(v\d+\.\d+\.\d+\)\s*$/, '').trim();
}

/**
 * Why `summary` would read wrong in the tag message, or null. The message already says
 * "vX.Y.Z: <milestone> milestone (…)", so the summary is only what goes in the brackets:
 * pasting the whole line from a dry run would repeat the version or the milestone.
 */
export function summaryProblem(summary: string, milestoneTitle: string | null): string | null {
  const text = summary.trim();
  const repeats = 'The summary is only what the milestone delivered: the tag message adds';
  if (/^v\d+\.\d+\.\d+/i.test(text)) return `${repeats} the version.`;
  const name = milestoneTitle ? milestoneName(milestoneTitle) : '';
  if (
    /\bmilestone\s*\(/i.test(text) ||
    (name && text.toLowerCase().startsWith(name.toLowerCase()))
  ) {
    return `${repeats} "${name || '<milestone>'} milestone (…)".`;
  }
  return null;
}

/** The tag message, in the format every release so far has used. */
export function tagMessage(version: string, milestoneTitle: string, summary: string): string {
  return `${version}: ${milestoneName(milestoneTitle)} milestone (${summary})`;
}

/** ⚑ keys in strings-review.md whose status isn't Reviewed. */
export function unreviewedFlagged(reviewMarkdown: string): { key: string; status: string }[] {
  const rows = reviewMarkdown.split('\n').filter((l) => l.startsWith('| `'));
  return rows
    .map((row) => row.split('|').map((c) => c.trim()))
    .filter((cells) => cells[2]?.includes('⚑') && cells[3] !== 'Reviewed')
    .map((cells) => ({ key: cells[1]!.replace(/`/g, ''), status: cells[3]! }));
}

/** The version tagged before `version`, to start the release notes from; null for the first. */
export function previousTag(tags: string[], version: string): string | null {
  const parse = (v: string) => v.slice(1).split('.').map(Number);
  const before = (a: string, b: string) => {
    const [x, y] = [parse(a), parse(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]!;
    return false;
  };
  const older = tags.filter((t) => VERSION.test(t) && before(t, version));
  return older.reduce<string | null>((best, t) => (!best || before(best, t) ? t : best), null);
}

/** The draft release's own text; GitHub appends the list of merged pull requests. */
export function releaseNotes(milestoneTitle: string, summary: string, heic: boolean): string {
  const lines = [`${milestoneName(milestoneTitle)} milestone: ${summary}.`];
  if (heic) {
    lines.push(
      '',
      '<!-- Before publishing: attach the sample HEIC tour and its CREDITS.txt (docs/runbooks/releases.md). -->',
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Minor and major releases attach a sample HEIC (docs/design.md); patch releases don't. */
export function needsSampleHeic(version: string): boolean {
  return /^v\d+\.\d+\.0$/.test(version) && !version.startsWith('v0.0.');
}

const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function ghJson<T>(path: string): T {
  return JSON.parse(run('gh', ['api', path])) as T;
}

export async function main(argv: string[], log = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      summary: { type: 'string' },
      commit: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const version = positionals[0] ?? '';
  const problems: string[] = [];
  if (!VERSION.test(version)) {
    log(
      'Usage: npm run release -- vX.Y.Z --summary "<what the milestone delivered>" [--commit <sha>] [--dry-run]',
    );
    return 2;
  }
  if (!values.summary?.trim())
    problems.push('--summary is required: one line on what the milestone delivered.');

  run('git', ['fetch', '-q', '--tags', 'origin']);
  const commit = run('git', ['rev-parse', values.commit ?? 'origin/main']);
  log(
    `Release ${version} at ${commit.slice(0, 7)} (${run('git', ['log', '-1', '--format=%s', commit])})`,
  );

  if (run('git', ['tag', '-l', version])) problems.push(`${version} is already tagged.`);

  const milestones = ghJson<{ title: string; state: string; open_issues: number }[]>(
    `repos/${REPO}/milestones?state=all&per_page=100`,
  );
  const milestone = milestones.find((m) => m.title.endsWith(`(${version})`));
  const summaryIssue = values.summary?.trim()
    ? summaryProblem(values.summary, milestone?.title ?? null)
    : null;
  if (summaryIssue) problems.push(summaryIssue);
  if (!milestone) problems.push(`No milestone titled "… (${version})".`);
  else if (milestone.state !== 'closed' || milestone.open_issues > 0) {
    problems.push(
      `Milestone "${milestone.title}" is ${milestone.state} with ${milestone.open_issues} open issue(s).`,
    );
  } else log(`✓ Milestone "${milestone.title}" is closed`);

  const runs = ghJson<{
    workflow_runs: { name: string; status: string; conclusion: string | null }[];
  }>(`repos/${REPO}/actions/runs?head_sha=${commit}&per_page=50`).workflow_runs;
  for (const name of WORKFLOWS) {
    const latest = runs.find((r) => r.name === name);
    if (latest?.conclusion === 'success') log(`✓ ${name} passed`);
    else
      problems.push(
        `Workflow ${name} on ${commit.slice(0, 7)}: ${latest ? `${latest.status} ${latest.conclusion ?? ''}`.trim() : 'no run'}.`,
      );
  }

  const flagged = unreviewedFlagged(run('git', ['show', `${commit}:locales/strings-review.md`]));
  if (flagged.length > 0) {
    problems.push(
      `⚑ strings not reviewed: ${flagged.map((f) => `${f.key} (${f.status})`).join(', ')}.`,
    );
  } else log('✓ Every ⚑ string is reviewed');

  try {
    run('npm', ['run', '-s', 'notices:check']);
    log('✓ THIRD_PARTY_NOTICES is up to date');
  } catch (err) {
    const out = `${(err as { stderr?: string }).stderr ?? ''}`.trim();
    problems.push(
      out.includes('out of date')
        ? 'THIRD_PARTY_NOTICES is out of date: run npm run notices and merge that first.'
        : `The notices check couldn't run: ${out.split('\n').find((l) => /Error/.test(l)) ?? out.slice(0, 200)}`,
    );
  }

  if (needsSampleHeic(version)) {
    log(
      `! ${version} is a minor or major release: attach the sample HEIC tour to its GitHub release (see the runbook).`,
    );
  }

  if (problems.length > 0) {
    log('');
    for (const p of problems) log(`✗ ${p}`);
    log('Nothing was tagged.');
    return 1;
  }

  const message = tagMessage(version, milestone!.title, values.summary!.trim());
  if (values['dry-run']) {
    log(`Dry run: would tag ${version} at ${commit.slice(0, 7)}:\n  ${message}`);
    log('and create a draft GitHub release for it.');
    return 0;
  }
  run('git', ['tag', '-a', version, commit, '-m', message]);
  run('git', ['push', '-q', 'origin', version]);
  const pushed = run('git', ['ls-remote', 'origin', `refs/tags/${version}^{}`]).split(/\s/)[0];
  if (pushed !== commit) {
    log(`✗ origin's ${version} points at ${pushed || 'nothing'}, not ${commit}.`);
    return 1;
  }
  log(`✓ Tagged and pushed ${version}: ${message}`);

  const since = previousTag(run('git', ['tag', '-l', 'v*']).split('\n'), version);
  const url = run('gh', [
    'release',
    'create',
    version,
    '--repo',
    REPO,
    '--draft',
    '--verify-tag',
    '--title',
    `${version}: ${milestoneName(milestone!.title)}`,
    '--notes',
    releaseNotes(milestone!.title, values.summary!.trim(), needsSampleHeic(version)),
    '--generate-notes',
    ...(since ? ['--notes-start-tag', since] : []),
  ]);
  log(`✓ Draft release: ${url}`);
  log('  Review it, attach the sample HEIC if this is a minor or major release, then publish.');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
