/**
 * Turns the screenshots the e2e tests took (`screens/manifest.json`, written by
 * tests/e2e/screens-reporter.ts) into a gallery page and a PR comment, highlighting the ones this
 * change is about.
 *
 *   node scripts/screens.ts [--base <ref>] [--label <name>]... [--head <sha>] [--run-url <url>]
 *                           [--previous <comment file>]
 *
 * A screenshot is highlighted when:
 * - its test is new or changed: a line between the test's start and the next test's changed;
 * - its screen's code changed: `src/web/screens/<name>…` highlights tests tagged `@<name>`, and so
 *   does any other file under `src/` that screen imports, directly or through other files, unless
 *   every screen does;
 * - a string it shows changed: a key added, edited or removed in `locales/en.json` that the page
 *   had drawn when the screenshot was taken (`strings` in the manifest);
 * - shared interface code changed (anything else in `src/web/`, a file every screen imports, or
 *   `locales/*.json`): all of them.
 *   For `locales/en.json` that means a file that isn't a map of strings, or a changed key that
 *   `src/web/` names but no screenshot shows. Keys `src/web/` never names (the CLI's, the export's)
 *   highlight nothing;
 * - the PR has the `screenshots:all` label: all of them.
 * With the `no-screenshots` label, no comment is written.
 *
 * `--previous` is the comment this one replaces: its commit and the ones it listed go under
 * "Earlier commits", and the comment says it was updated.
 *
 * `--base` defaults to `origin/main`; the diff runs from where this branch left it to the working
 * tree, so uncommitted changes count. Writes `screens/screenshots.html` and, unless skipped,
 * `screens/comment.md`. The comment has a `{{GALLERY_URL}}` placeholder: the gallery's address is
 * known only once CI has uploaded it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ShotTest {
  /** Spec file, relative to the repository root. */
  file: string;
  line: number;
  /** Last line before the next test in the file; absent for the file's last test. */
  endLine?: number;
  title: string;
  tags: string[];
}

interface ShotBase {
  title: string;
  /** `1280x800` or `1024x640`. */
  size: string;
  /** File name in `screens/`. */
  image: string;
  test: ShotTest;
  /**
   * Message keys (`locales/en.json`) the page had drawn when it was taken. Absent in a manifest
   * from before the tests recorded them.
   */
  strings?: string[];
}

export type Shot =
  | (ShotBase & { kind: 'screen' })
  | (ShotBase & { kind: 'flow'; steps: { caption: string; image: string }[] });

export interface Manifest {
  /** False when some tests failed, so some screenshots may be missing. */
  complete: boolean;
  shots: Shot[];
}

/** Window sizes shown in a PR, widest first. Each has its own manifest. */
export const SCREEN_SIZES = ['1280x800', '1024x640'] as const;

/**
 * The manifest for one window size. Sizes are kept apart because in CI each size runs in its
 * own job: their files can be gathered into one folder without overwriting each other.
 */
export function manifestFile(size: string): string {
  return `manifest-${size}.json`;
}

/**
 * Every size's screenshots together. Complete only if every size's run came back complete: a
 * size with no manifest means its run never finished, so its screenshots may be missing.
 */
export function combineManifests(bySize: Map<string, Manifest>): Manifest {
  const parts = [...bySize.values()];
  return {
    complete: SCREEN_SIZES.every((size) => bySize.get(size)?.complete === true),
    shots: parts
      .flatMap((part) => part.shots)
      .sort((a, b) => a.title.localeCompare(b.title) || a.size.localeCompare(b.size)),
  };
}

/** Changed lines per file (new-side line numbers); `'all'` for a new or rewritten file. */
export type Changes = Map<string, Set<number> | 'all'>;

export const ALL_LABEL = 'screenshots:all';
export const SKIP_LABEL = 'no-screenshots';
export const COMMENT_MARKER = '<!-- screenshots -->';
export const GALLERY_PLACEHOLDER = '{{GALLERY_URL}}';
export const SIZES = ['1280x800', '1024x640'] as const;
/** Gallery images are drawn at this fraction of their window size. */
const GALLERY_SCALE = 0.5;

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'screen'
  );
}

/** Reads `git diff -U0` output into the lines it adds or changes, per file. */
export function parseDiff(diff: string): Changes {
  const changes: Changes = new Map();
  let file: string | null = null;
  let isNew = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = null;
      isNew = false;
    } else if (line.startsWith('new file mode')) {
      isNew = true;
    } else if (line.startsWith('+++ ')) {
      const path = line.slice(4);
      file = path === '/dev/null' ? null : path.replace(/^b\//, '');
      if (file) changes.set(file, isNew ? 'all' : new Set());
    } else if (line.startsWith('--- ')) {
      // The old side: a deleted file still counts as a change to it.
      const path = line.slice(4);
      if (path !== '/dev/null') changes.set(path.replace(/^a\//, ''), new Set());
    } else if (file && line.startsWith('@@')) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) continue;
      const start = Number(match[1]);
      const count = match[2] === undefined ? 1 : Number(match[2]);
      const lines = changes.get(file);
      if (lines === 'all' || !lines) continue;
      // A pure deletion (count 0) still touches the line it was removed after.
      if (count === 0) lines.add(start);
      for (let n = start; n < start + count; n++) lines.add(n);
    }
  }
  return changes;
}

/** The interface strings; the e2e run records which of its keys each screenshot shows. */
export const STRINGS_FILE = 'locales/en.json';

/** `{ a: { b: 'text' } }` as `a.b` → `text`; null if anything but nested objects and strings. */
export function flattenMessages(json: unknown): Map<string, string> | null {
  const out = new Map<string, string>();
  const walk = (node: unknown, prefix: string): boolean => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return false;
    for (const [name, value] of Object.entries(node)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (typeof value === 'string') out.set(key, value);
      else if (!walk(value, key)) return false;
    }
    return true;
  };
  return walk(json, '') ? out : null;
}

/**
 * Keys added, edited or removed between two versions of the strings file (null: no file on that
 * side), sorted; `'unreadable'` when either side isn't a map of strings.
 */
export function changedKeys(before: string | null, after: string | null): string[] | 'unreadable' {
  const read = (text: string | null) => {
    if (text === null) return new Map<string, string>();
    try {
      return flattenMessages(JSON.parse(text));
    } catch {
      return null;
    }
  };
  const [old, now] = [read(before), read(after)];
  if (!old || !now) return 'unreadable';
  const keys = new Set([...old.keys(), ...now.keys()]);
  return [...keys].filter((key) => old.get(key) !== now.get(key)).sort();
}

/**
 * Whether the web app's source names a key: as a string literal, or as a template literal that
 * starts with the key's first segments (`` `tileJob.builtOn.${key}.name` ``). A key built wholly
 * from a variable isn't seen; the screenshots that record it still are.
 */
export function webKeyMatcher(sources: string[]): (key: string) => boolean {
  const literals = new Set<string>();
  const prefixes: string[] = [];
  for (const source of sources) {
    for (const m of source.matchAll(/(['"])([A-Za-z][\w.-]*)\1/g)) literals.add(m[2]!);
    for (const m of source.matchAll(/`([A-Za-z][\w-]*(?:\.[\w-]+)*\.)\$\{/g)) prefixes.push(m[1]!);
  }
  return (key) => literals.has(key) || prefixes.some((prefix) => key.startsWith(prefix));
}

/** What changed in the strings file, as `reasonFor` uses it. */
export interface StringChanges {
  /** Keys added, edited or removed; `'unreadable'` when the file isn't a map of strings. */
  keys: string[] | 'unreadable';
  /** Changed keys the web app names that no screenshot shows: they may be anywhere. */
  unshown: string[];
}

export function stringChanges(
  keys: string[] | 'unreadable',
  manifest: Manifest,
  namedByWeb: (key: string) => boolean,
): StringChanges {
  if (keys === 'unreadable') return { keys, unshown: [] };
  const shown = new Set(manifest.shots.flatMap((shot) => shot.strings ?? []));
  return { keys, unshown: keys.filter((key) => !shown.has(key) && namedByWeb(key)) };
}

/** `` `a` ``, `` `a`, `b` `` … at most three, then how many more. */
function keyList(keys: string[]): string {
  const MAX = 3;
  const named = keys
    .slice(0, MAX)
    .map((key) => `\`${key}\``)
    .join(', ');
  return keys.length > MAX ? `${named} and ${keys.length - MAX} more` : named;
}

/** Which screens use each source file: the screens, and each file to the screens importing it. */
export interface Owners {
  screens: string[];
  users: Map<string, Set<string>>;
}

/** Relative imports: `from './x.ts'`, `import './x.ts'` and `import('./x.ts')`. */
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*'(\.{1,2}\/[^']+)'/g;
const SCREEN_ENTRY = /^src\/web\/screens\/([a-z0-9-]+)\.ts$/;

/**
 * Follows each screen's imports (`src/web/screens/<name>.ts`) through `sources` (path from the
 * repository root → text), so a change to a file it reaches can highlight that screen alone.
 */
export function screenOwners(sources: Map<string, string>): Owners {
  const screens: string[] = [];
  const users = new Map<string, Set<string>>();
  for (const entry of sources.keys()) {
    const screen = SCREEN_ENTRY.exec(entry)?.[1];
    if (!screen) continue;
    screens.push(screen);
    const seen = new Set<string>();
    const todo = [entry];
    while (todo.length > 0) {
      const file = todo.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      users.set(file, (users.get(file) ?? new Set()).add(screen));
      for (const [, spec] of (sources.get(file) ?? '').matchAll(IMPORT)) {
        const target = posix.join(posix.dirname(file), spec!);
        if (sources.has(target)) todo.push(target);
      }
    }
  }
  return { screens: screens.sort(), users };
}

/**
 * Why a screenshot is highlighted, or null. Without `strings`, any change to the strings file
 * counts as shared.
 */
export function reasonFor(
  shot: Shot,
  changes: Changes,
  labels: string[],
  strings?: StringChanges,
  owners?: Owners,
): string | null {
  if (labels.includes(ALL_LABEL)) return `\`${ALL_LABEL}\` label`;
  const spec = changes.get(shot.test.file);
  if (spec === 'all') return 'new test';
  if (spec) {
    const end = shot.test.endLine ?? Number.POSITIVE_INFINITY;
    for (const line of spec) if (line >= shot.test.line && line <= end) return 'test changed';
  }
  let shown: string | null = null;
  let shared: string | null = null;
  for (const file of changes.keys()) {
    const screenFile = /^src\/web\/screens\/([a-z0-9-]+)(?:\.ts|\/)/.exec(file);
    if (screenFile) {
      if (shot.test.tags.includes(`@${screenFile[1]}`)) return `\`${file}\` changed`;
    } else if (file === STRINGS_FILE && strings && strings.keys !== 'unreadable') {
      const own = strings.keys.filter((key) => shot.strings?.includes(key));
      if (own.length > 0) shown = `${keyList(own)} changed`;
      if (strings.unshown.length > 0) {
        shared ??= `${keyList(strings.unshown)} changed, in no screenshot (shared)`;
      }
    } else {
      const users = owners?.users.get(file);
      if (users && users.size < owners!.screens.length) {
        if (shot.test.tags.some((tag) => users.has(tag.slice(1)))) return `\`${file}\` changed`;
      } else if (users || file.startsWith('src/web/') || /^locales\/[^/]+\.json$/.test(file)) {
        shared ??= `\`${file}\` changed (shared)`;
      }
    }
  }
  return shown ?? shared;
}

export interface Row {
  title: string;
  kind: Shot['kind'];
  reason: string | null;
  test: ShotTest;
  bySize: Map<string, Shot>;
}

/** One row per title, sizes side by side; highlighted rows first, both in title order. */
export function rows(
  manifest: Manifest,
  changes: Changes,
  labels: string[],
  strings?: StringChanges,
  owners?: Owners,
): Row[] {
  const byTitle = new Map<string, Row>();
  for (const shot of manifest.shots) {
    const row = byTitle.get(shot.title) ?? {
      title: shot.title,
      kind: shot.kind,
      reason: reasonFor(shot, changes, labels, strings, owners),
      test: shot.test,
      bySize: new Map(),
    };
    row.bySize.set(shot.size, shot);
    byTitle.set(shot.title, row);
  }
  return [...byTitle.values()].sort(
    (a, b) => Number(!a.reason) - Number(!b.reason) || a.title.localeCompare(b.title),
  );
}

export function anchor(title: string, size?: string): string {
  return size ? `${slugify(title)}-${size}` : slugify(title);
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

/** Markdown table cell text: no pipes, no HTML, no line breaks. */
export function escapeCell(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\|`*_[\]<>]/g, (c) => `\\${c}`)
    .trim();
}

function sizeLabel(size: string) {
  return size.replace('x', ' × ');
}

export interface Context {
  /** Commit the screenshots were taken from. */
  head?: string;
  /** Link to the CI run. */
  runUrl?: string;
  /** Earlier commits' screenshots in this PR, newest first (from the comment being replaced). */
  earlier?: Version[];
}

/** One commit's screenshots, as the PR comment remembers them. */
export interface Version {
  head: string;
  run: string;
  gallery: string;
}

/** The comment carries its own history in a hidden line, so each update can list the earlier ones. */
export const DATA_PREFIX = '<!-- screenshots-data ';
const DATA_SUFFIX = ' -->';
/** Earlier commits listed; their galleries expire after 90 days anyway. */
const MAX_EARLIER = 30;

const isVersion = (v: unknown): v is Version => {
  const { head, run, gallery } = (v ?? {}) as Record<string, unknown>;
  // Strict shapes: the values go back into the comment, inside an HTML comment and links.
  // Commit hashes are 40 hex digits, or 64 in a SHA-256 repository like this one.
  const url = (u: unknown) => typeof u === 'string' && /^https:\/\/github\.com\/[\w./#-]+$/.test(u);
  return typeof head === 'string' && /^[0-9a-f]{7,64}$/.test(head) && url(run) && url(gallery);
};

/**
 * The versions listed under "Earlier commits" when the comment is replaced: the one it showed,
 * then the ones it listed. A re-run of the same commit replaces that commit's entry.
 */
export function earlierVersions(previousComment: string, head: string): Version[] {
  const line = previousComment.split('\n').find((l) => l.startsWith(DATA_PREFIX));
  if (!line?.endsWith(DATA_SUFFIX)) {
    // A comment from before the hidden line: read its sentence instead.
    const m = /from `([0-9a-f]+)` in \[this run\]\(([^)\s]+)\)\. The \[gallery\]\(([^)\s]+)\)/.exec(
      previousComment,
    );
    const version = m ? { head: m[1], run: m[2], gallery: m[3] } : null;
    return isVersion(version) && version.head !== head.slice(0, version.head.length)
      ? [version]
      : [];
  }
  let data: unknown;
  try {
    data = JSON.parse(line.slice(DATA_PREFIX.length, -DATA_SUFFIX.length));
  } catch {
    return [];
  }
  const { earlier, ...current } = (data ?? {}) as { earlier?: unknown };
  const all = [current, ...(Array.isArray(earlier) ? earlier : [])].filter(isVersion);
  const seen = new Set([head]);
  return all
    .filter((v) => !seen.has(v.head) && seen.add(v.head))
    .slice(0, MAX_EARLIER)
    .map(({ head, run, gallery }) => ({ head, run, gallery }));
}

/** The gallery: one self-contained page, images inline, so it opens straight from CI. */
export function galleryHtml(
  all: Row[],
  manifest: Manifest,
  readImage: (file: string) => Buffer,
  context: Context,
): string {
  const src = (file: string) =>
    `data:image/${file.endsWith('.webp') ? 'webp' : 'png'};base64,${readImage(file).toString('base64')}`;
  const figure = (row: Row) =>
    SIZES.map((size) => {
      const shot = row.bySize.get(size);
      if (!shot) return '';
      const [w, h] = size.split('x');
      const dims = `width="${w}" height="${h}"`;
      const steps =
        shot.kind === 'flow'
          ? `<ol class="steps">${shot.steps
              .map(
                (step) =>
                  `<li><img ${dims} src="${src(step.image)}" alt=""><span>${escapeHtml(step.caption)}</span></li>`,
              )
              .join('')}</ol>`
          : '';
      // Both sizes at the same scale, so the narrower window looks narrower.
      const width = Math.round(Number(w) * GALLERY_SCALE);
      return `<figure id="${anchor(row.title, size)}" style="width:${width}px"><figcaption>${sizeLabel(size)}</figcaption><img ${dims} src="${src(shot.image)}" alt="${escapeHtml(row.title)}, ${sizeLabel(size)}">${steps}</figure>`;
    }).join('');
  const section = (row: Row) =>
    `<section id="${anchor(row.title)}"><h3>${escapeHtml(row.title)}${row.kind === 'flow' ? ' <small>(animation)</small>' : ''}</h3><p class="meta">${row.reason ? `${escapeHtml(row.reason.replaceAll('`', ''))} · ` : ''}${escapeHtml(row.test.file)}:${row.test.line} — ${escapeHtml(row.test.title)}</p><div class="sizes">${figure(row)}</div></section>`;
  const highlighted = all.filter((row) => row.reason);
  const rest = all.filter((row) => !row.reason);
  const source = [
    context.head ? `Commit ${escapeHtml(context.head.slice(0, 7))}` : 'Local run',
    context.runUrl
      ? `<a href="${escapeHtml(context.runUrl)}" target="_blank" rel="noopener">CI run</a>`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<title>Screenshots${context.head ? ` · ${escapeHtml(context.head.slice(0, 7))}` : ''}</title>
<style>
  :root { color-scheme: dark light; font: 14px/1.4 system-ui, sans-serif; }
  body { margin: 24px; }
  section { margin: 0 0 32px; }
  h3 { margin: 0 0 4px; }
  .meta { margin: 0 0 8px; opacity: 0.7; }
  .sizes { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
  figure { margin: 0; }
  figure { max-width: 100%; }
  figure > img { display: block; width: 100%; height: auto; border: 1px solid #8884; }
  figcaption { opacity: 0.7; }
  .steps { display: flex; flex-wrap: wrap; gap: 8px; padding: 0; list-style: none; }
  .steps img { display: block; width: 200px; height: auto; border: 1px solid #8884; }
  .warning { padding: 8px 12px; border: 1px solid #c90; }
</style>
</head>
<body>
<h1>Screenshots</h1>
<p>${source}</p>
${manifest.complete ? '' : '<p class="warning">Some e2e tests failed, so some screenshots may be missing.</p>'}
<h2>This change (${highlighted.length})</h2>
${highlighted.length ? highlighted.map(section).join('\n') : '<p>No screens changed.</p>'}
<details${highlighted.length ? '' : ' open'}>
<summary><h2 style="display:inline">Everything else (${rest.length})</h2></summary>
${rest.map(section).join('\n')}
</details>
<script>
  // Comment links point at one screenshot (#name-1280x800). Open "Everything else" if it is
  // in there, and scroll again once the images are in, in case anything moved.
  function show() {
    const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target) return;
    const details = target.closest('details');
    if (details) details.open = true;
    target.scrollIntoView();
  }
  addEventListener('hashchange', show);
  addEventListener('load', show);
</script>
</body>
</html>
`;
}

/** The PR comment: the highlighted screenshots as a table of links into the gallery. */
export function commentMarkdown(all: Row[], manifest: Manifest, context: Context): string {
  const highlighted = all.filter((row) => row.reason);
  const link = (row: Row, size: string) =>
    row.bySize.has(size)
      ? `[${row.kind === 'flow' ? 'animation' : 'screenshot'}](${GALLERY_PLACEHOLDER}#${anchor(row.title, size)})`
      : '';
  const earlier = context.earlier ?? [];
  const short = (sha: string) => `\`${sha.slice(0, 7)}\``;
  const lines = [COMMENT_MARKER];
  if (context.head && context.runUrl) {
    const data = { head: context.head, run: context.runUrl, gallery: GALLERY_PLACEHOLDER, earlier };
    lines.push(`${DATA_PREFIX}${JSON.stringify(data)}${DATA_SUFFIX}`);
  }
  lines.push('### Screenshots', '');
  if (context.head && earlier[0]) {
    lines.push(
      `**Edit:** updated for ${short(context.head)} (previously ${short(earlier[0].head)}).`,
      '',
    );
  }
  lines.push(
    [
      'Taken by the e2e tests',
      context.head ? ` from \`${context.head.slice(0, 7)}\`` : '',
      context.runUrl ? ` in [this run](${context.runUrl})` : '',
      `. The [gallery](${GALLERY_PLACEHOLDER}) has all ${all.length}; opening it needs a GitHub sign-in, and CI keeps it 90 days.`,
    ].join(''),
    '',
  );
  if (!manifest.complete) {
    lines.push('Some e2e tests failed, so some screenshots may be missing.', '');
  }
  if (highlighted.length === 0) {
    lines.push('No screens changed in this PR.');
  } else {
    lines.push(
      '| Screen | 1280 × 800 | 1024 × 640 | Why |',
      '| ------ | ---------- | ---------- | --- |',
      ...highlighted.map(
        (row) =>
          `| ${escapeCell(row.title)} | ${link(row, '1280x800')} | ${link(row, '1024x640')} | ${row.reason} |`,
      ),
    );
  }
  if (earlier.length > 0) {
    lines.push(
      '',
      `<details><summary>Earlier commits (${earlier.length})</summary>`,
      '',
      '| Commit | Gallery | Run |',
      '| ------ | ------- | --- |',
      ...earlier.map((v) => `| ${short(v.head)} | [gallery](${v.gallery}) | [run](${v.run}) |`),
      '',
      'Galleries expire 90 days after their run.',
      '',
      '</details>',
    );
  }
  return `${lines.join('\n')}\n`;
}

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function parseArgs(argv: string[]) {
  const options: {
    base: string;
    labels: string[];
    head?: string;
    runUrl?: string;
    previous?: string;
  } = {
    base: 'origin/main',
    labels: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    const flag = argv[i];
    if (value === undefined || !flag?.startsWith('--')) {
      throw new Error(
        `Usage: node scripts/screens.ts [--base <ref>] [--label <name>]... [--head <sha>] [--run-url <url>] [--previous <comment file>]`,
      );
    }
    if (flag === '--base') options.base = value;
    else if (flag === '--label')
      options.labels.push(
        ...value
          .split(/[\n,]/)
          .map((l) => l.trim())
          .filter(Boolean),
      );
    else if (flag === '--head') options.head = value;
    else if (flag === '--run-url') options.runUrl = value;
    else if (flag === '--previous') options.previous = value;
    else throw new Error(`Unknown option ${flag}`);
    i++;
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const dir = 'screens';
  const bySize = new Map<string, Manifest>();
  for (const size of SCREEN_SIZES) {
    const file = join(dir, manifestFile(size));
    if (existsSync(file)) bySize.set(size, JSON.parse(readFileSync(file, 'utf8')) as Manifest);
  }
  if (bySize.size === 0) {
    console.error(
      `No manifests in ${dir}/: run the e2e tests with SCREENS=1 first (npm run screens).`,
    );
    process.exit(1);
  }
  const manifest = combineManifests(bySize);
  const since = git(['merge-base', options.base, 'HEAD']).trim();
  const changes = parseDiff(git(['diff', '-U0', '--no-color', '--no-ext-diff', since]));
  let strings: StringChanges | undefined;
  if (changes.has(STRINGS_FILE)) {
    let before: string | null = null;
    try {
      before = git(['show', `${since}:${STRINGS_FILE}`]);
    } catch {
      // Not there at the base: every key is new.
    }
    const after = existsSync(STRINGS_FILE) ? readFileSync(STRINGS_FILE, 'utf8') : null;
    const web = readdirSync('src/web', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(join('src/web', file), 'utf8'));
    strings = stringChanges(changedKeys(before, after), manifest, webKeyMatcher(web));
  }
  const sources = new Map(
    readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => [posix.join('src', file), readFileSync(join('src', file), 'utf8')]),
  );
  const all = rows(manifest, changes, options.labels, strings, screenOwners(sources));
  const context: Context = {
    ...(options.head ? { head: options.head } : {}),
    ...(options.runUrl ? { runUrl: options.runUrl } : {}),
    ...(options.head && options.previous && existsSync(options.previous)
      ? { earlier: earlierVersions(readFileSync(options.previous, 'utf8'), options.head) }
      : {}),
  };
  const gallery = join(dir, 'screenshots.html');
  writeFileSync(
    gallery,
    galleryHtml(all, manifest, (file) => readFileSync(join(dir, file)), context),
  );
  const highlighted = all.filter((row) => row.reason).length;
  console.log(`${gallery}: ${all.length} screens, ${highlighted} highlighted`);
  if (options.labels.includes(SKIP_LABEL)) {
    console.log(`\`${SKIP_LABEL}\` label: no comment.`);
    return;
  }
  writeFileSync(join(dir, 'comment.md'), commentMarkdown(all, manifest, context));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
