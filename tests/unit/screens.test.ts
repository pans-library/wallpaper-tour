import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../src/shared/i18n.ts';
import {
  clearShownStrings,
  recordShownStrings,
  SHOWN_STRINGS,
} from '../../src/web/shown-strings.ts';
import {
  ALL_LABEL,
  changedKeys,
  combineManifests,
  commentMarkdown,
  earlierVersions,
  COMMENT_MARKER,
  escapeCell,
  galleryHtml,
  GALLERY_PLACEHOLDER,
  parseArgs,
  parseDiff,
  reasonFor,
  rows,
  screenOwners,
  stringChanges,
  webKeyMatcher,
  type Changes,
  type Manifest,
  type Shot,
} from '../../scripts/screens.ts';

function shot(over: Partial<Shot['test']> = {}, title = 'Library, first run'): Shot {
  return {
    kind: 'screen',
    title,
    size: '1280x800',
    image: 'x.png',
    test: {
      file: 'tests/e2e/library.spec.ts',
      line: 20,
      endLine: 39,
      title: 'an empty workspace shows where to put images',
      tags: ['@library'],
      ...over,
    },
  };
}

const changed = (entries: [string, number[] | 'all'][]): Changes =>
  new Map(entries.map(([file, lines]) => [file, lines === 'all' ? 'all' : new Set(lines)]));

describe('parseDiff', () => {
  it('reads changed lines, new files and deleted files', () => {
    const diff = [
      'diff --git a/tests/e2e/library.spec.ts b/tests/e2e/library.spec.ts',
      'index 1..2 100644',
      '--- a/tests/e2e/library.spec.ts',
      '+++ b/tests/e2e/library.spec.ts',
      '@@ -10 +10 @@ test(',
      '-old',
      '+new',
      '@@ -30,0 +31,2 @@',
      '+a',
      '+b',
      '@@ -50,3 +52,0 @@',
      '-gone',
      'diff --git a/tests/e2e/new.spec.ts b/tests/e2e/new.spec.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/tests/e2e/new.spec.ts',
      '@@ -0,0 +1,3 @@',
      'diff --git a/src/web/old.ts b/src/web/old.ts',
      'deleted file mode 100644',
      '--- a/src/web/old.ts',
      '+++ /dev/null',
      '@@ -1,4 +0,0 @@',
    ].join('\n');
    const changes = parseDiff(diff);
    expect([...(changes.get('tests/e2e/library.spec.ts') as Set<number>)].sort()).toEqual([
      10, 31, 32, 52,
    ]);
    expect(changes.get('tests/e2e/new.spec.ts')).toBe('all');
    expect(changes.has('src/web/old.ts')).toBe(true);
  });
});

describe('reasonFor', () => {
  it('highlights a test whose own lines changed, not its neighbours', () => {
    expect(reasonFor(shot(), changed([['tests/e2e/library.spec.ts', [25]]]), [])).toBe(
      'test changed',
    );
    expect(reasonFor(shot(), changed([['tests/e2e/library.spec.ts', [40]]]), [])).toBeNull();
    expect(reasonFor(shot(), changed([['tests/e2e/library.spec.ts', [19]]]), [])).toBeNull();
  });

  it('runs the last test in a file to its end', () => {
    const last = shot();
    delete last.test.endLine;
    expect(reasonFor(last, changed([['tests/e2e/library.spec.ts', [900]]]), [])).toBe(
      'test changed',
    );
  });

  it('highlights every test in a new spec file', () => {
    expect(reasonFor(shot(), changed([['tests/e2e/library.spec.ts', 'all']]), [])).toBe('new test');
  });

  it("highlights a screen's tests when its code changes", () => {
    const changes = changed([['src/web/screens/library.ts', [3]]]);
    expect(reasonFor(shot(), changes, [])).toBe('`src/web/screens/library.ts` changed');
    expect(reasonFor(shot({ tags: ['@editor'] }), changes, [])).toBeNull();
    expect(
      reasonFor(
        shot({ tags: ['@editor'] }),
        changed([['src/web/screens/editor/view.ts', [1]]]),
        [],
      ),
    ).toBe('`src/web/screens/editor/view.ts` changed');
  });

  it('highlights everything for shared interface code and strings', () => {
    expect(reasonFor(shot({ tags: [] }), changed([['src/web/style.css', [1]]]), [])).toBe(
      '`src/web/style.css` changed (shared)',
    );
    expect(reasonFor(shot({ tags: [] }), changed([['locales/en.json', [1]]]), [])).toMatch(
      /shared/,
    );
  });

  it('ignores server code, docs and the strings review file', () => {
    const changes = changed([
      ['src/server/app.ts', [1]],
      ['docs/design.md', [1]],
      ['locales/strings-review.md', [1]],
    ]);
    expect(reasonFor(shot(), changes, [])).toBeNull();
  });

  it('highlights everything with the label', () => {
    expect(reasonFor(shot(), new Map(), [ALL_LABEL])).toMatch(ALL_LABEL);
  });

  describe('files a screen imports', () => {
    const owners = screenOwners(
      new Map([
        [
          'src/web/screens/review.ts',
          "import { h } from '../dom.ts';\nimport { mode } from '../review/mode.ts';",
        ],
        [
          'src/web/screens/editor.ts',
          "import type { I18n } from '../app.ts';\nimport { h } from '../dom.ts';\n" +
            "const later = () => import('../editor/present.ts');",
        ],
        ['src/web/screens/library.ts', "import { h } from '../dom.ts';"],
        ['src/web/review/mode.ts', "import { spread } from '../../shared/tour/time.ts';"],
        ['src/web/editor/present.ts', "import '../review/mode.ts';"],
        ['src/shared/tour/time.ts', ''],
        ['src/web/dom.ts', ''],
        ['src/web/app.ts', ''],
        ['src/web/main.ts', "import { review } from './screens/review.ts';"],
      ]),
    );

    it('follows imports, also dynamic and side-effect ones, through every level', () => {
      expect(owners.screens).toEqual(['editor', 'library', 'review']);
      expect([...owners.users.get('src/web/review/mode.ts')!].sort()).toEqual(['editor', 'review']);
      expect([...owners.users.get('src/shared/tour/time.ts')!].sort()).toEqual([
        'editor',
        'review',
      ]);
      expect([...owners.users.get('src/web/app.ts')!]).toEqual(['editor']);
      expect(owners.users.has('src/web/main.ts')).toBe(false);
    });

    it('highlights only the screens that use a changed file, src/shared included', () => {
      const changes = changed([['src/web/review/mode.ts', [1]]]);
      const review = shot({ tags: ['@review'] }, 'Review, storyboard');
      expect(reasonFor(review, changes, [], undefined, owners)).toBe(
        '`src/web/review/mode.ts` changed',
      );
      expect(reasonFor(shot(), changes, [], undefined, owners)).toBeNull();
      const shared = changed([['src/shared/tour/time.ts', [1]]]);
      expect(reasonFor(review, shared, [], undefined, owners)).toBe(
        '`src/shared/tour/time.ts` changed',
      );
      expect(reasonFor(shot(), shared, [], undefined, owners)).toBeNull();
    });

    it('still highlights everything for a file every screen uses, or no screen reaches', () => {
      for (const file of ['src/web/dom.ts', 'src/web/main.ts', 'src/web/style.css']) {
        expect(reasonFor(shot(), changed([[file, [1]]]), [], undefined, owners)).toBe(
          `\`${file}\` changed (shared)`,
        );
      }
    });
  });
});

describe('recording the strings a page draws', () => {
  afterEach(() => vi.unstubAllGlobals());
  const browser = (webdriver: boolean) => {
    const window: Partial<Window> = {};
    vi.stubGlobal('navigator', { webdriver });
    vi.stubGlobal('window', window);
    return window;
  };

  it('records each key asked for, under test automation, until the next screen', async () => {
    const window = browser(true);
    const i18n = await createI18n();
    recordShownStrings(i18n);
    expect(i18n.t('library.pixels', { width: 2, height: 1 })).toBe('2 × 1');
    i18n.t(['tileJob.title', 'app.title']);
    expect([...window[SHOWN_STRINGS]!]).toEqual(['library.pixels', 'tileJob.title', 'app.title']);
    clearShownStrings();
    expect(window[SHOWN_STRINGS]!.size).toBe(0);
  });

  it('records nothing for a real user', async () => {
    const window = browser(false);
    const i18n = await createI18n();
    const t = i18n.t;
    recordShownStrings(i18n);
    expect(i18n.t).toBe(t);
    expect(window[SHOWN_STRINGS]).toBeUndefined();
  });
});

describe('changed strings', () => {
  const en = (messages: object) => JSON.stringify(messages, null, 2);
  const base = en({
    library: { title: 'Source images', unreadable: "Can't read this image" },
    tileJob: { ready: { title: 'Tiles are ready' }, done: 'Done' },
    cli: { doctor: { title: 'Doctor' } },
  });

  it('reads the keys added, edited and removed, nested or not', () => {
    const head = en({
      library: { title: 'Sources', unreadable: "Can't read this image" },
      tileJob: { ready: { title: 'Tiles are ready', body: 'New' } },
      cli: { doctor: { title: 'Doctor' } },
    });
    expect(changedKeys(base, head)).toEqual([
      'library.title',
      'tileJob.done',
      'tileJob.ready.body',
    ]);
  });

  it('finds no change when only the layout or order changes', () => {
    const reordered = JSON.stringify({ cli: { doctor: { title: 'Doctor' } }, ...JSON.parse(base) });
    expect(changedKeys(base, reordered)).toEqual([]);
  });

  it('treats a missing file as having no keys', () => {
    expect(changedKeys(null, en({ a: { b: 'x' } }))).toEqual(['a.b']);
    expect(changedKeys(en({ a: { b: 'x' } }), null)).toEqual(['a.b']);
  });

  it('gives up on anything but nested strings', () => {
    expect(changedKeys(base, '{ not json')).toBe('unreadable');
    expect(changedKeys('[]', base)).toBe('unreadable');
    expect(changedKeys(base, en({ a: { b: 1 } }))).toBe('unreadable');
    expect(changedKeys(base, en({ a: ['x'] }))).toBe('unreadable');
  });

  it("sees the keys the web app's source names, literally or by a template's start", () => {
    const named = webKeyMatcher([
      "h.p(i18n.t('library.title'));",
      'i18n.t("tileJob.ready.title")',
      'i18n.t(`credits.builtOn.${key}.name`)',
      'const label = `${count} items`;',
    ]);
    expect(named('library.title')).toBe(true);
    expect(named('tileJob.ready.title')).toBe(true);
    expect(named('credits.builtOn.sharp.name')).toBe(true);
    expect(named('tileJob.ready.body')).toBe(false);
    expect(named('cli.doctor.title')).toBe(false);
  });

  const tiled = (title: string, strings?: string[]): Shot => ({
    ...shot({ tags: ['@tile-job'] }, title),
    ...(strings ? { strings } : {}),
  });
  const manifest: Manifest = {
    complete: true,
    shots: [
      tiled('Tile job, tiles are ready', ['app.title', 'tileJob.ready.title']),
      tiled("Tile job, can't read the image", ['app.title', 'library.unreadable']),
      { ...shot(), strings: ['app.title', 'library.title', 'library.unreadable'] },
    ],
  };
  const enChanged = changed([['locales/en.json', [4]]]);
  const web = (key: string) => !key.startsWith('cli.');
  const reasons = (keys: string[] | 'unreadable', m = manifest) =>
    rows(m, enChanged, [], stringChanges(keys, m, web)).map((row) => [row.title, row.reason]);

  it('highlights only the screenshots that show a changed key, naming it', () => {
    expect(reasons(['library.unreadable'])).toEqual([
      ['Library, first run', '`library.unreadable` changed'],
      ["Tile job, can't read the image", '`library.unreadable` changed'],
      ['Tile job, tiles are ready', null],
    ]);
  });

  it('names at most three keys', () => {
    const many = ['a.a', 'a.b', 'a.c', 'a.d', 'a.e'];
    const m: Manifest = { complete: true, shots: [{ ...shot(), strings: many }] };
    expect(reasons(many.slice(0, 3), m)[0]![1]).toBe('`a.a`, `a.b`, `a.c` changed');
    expect(reasons(many, m)[0]![1]).toBe('`a.a`, `a.b`, `a.c` and 2 more changed');
  });

  it('highlights nothing for strings no screen uses', () => {
    expect(reasons(['cli.doctor.title']).every(([, reason]) => reason === null)).toBe(true);
    expect(reasons([]).every(([, reason]) => reason === null)).toBe(true);
  });

  it('falls back to everything for a key the web app uses that no screenshot shows', () => {
    expect(reasons(['tileJob.done', 'tileJob.ready.title'])).toEqual([
      ['Library, first run', '`tileJob.done` changed, in no screenshot (shared)'],
      ["Tile job, can't read the image", '`tileJob.done` changed, in no screenshot (shared)'],
      ['Tile job, tiles are ready', '`tileJob.ready.title` changed'],
    ]);
  });

  it('falls back to everything when the file is not a map of strings', () => {
    expect(reasons('unreadable').map(([, reason]) => reason)).toEqual([
      '`locales/en.json` changed (shared)',
      '`locales/en.json` changed (shared)',
      '`locales/en.json` changed (shared)',
    ]);
  });

  it('falls back to everything for screenshots from before keys were recorded', () => {
    const old: Manifest = {
      complete: true,
      shots: manifest.shots.map((s) => {
        const copy = { ...s };
        delete copy.strings;
        return copy;
      }),
    };
    expect(reasons(['library.unreadable'], old).map(([, reason]) => reason)).toEqual([
      '`library.unreadable` changed, in no screenshot (shared)',
      '`library.unreadable` changed, in no screenshot (shared)',
      '`library.unreadable` changed, in no screenshot (shared)',
    ]);
  });

  it("puts a screen's own code before its strings, and its strings before shared code", () => {
    const strings = stringChanges(['library.unreadable'], manifest, web);
    const both = changed([
      ['src/web/style.css', [1]],
      ['locales/en.json', [4]],
      ['src/web/screens/tile-job.ts', [1]],
    ]);
    const library = manifest.shots[2]!;
    const tile = manifest.shots[1]!;
    expect(reasonFor(tile, both, [], strings)).toBe('`src/web/screens/tile-job.ts` changed');
    expect(reasonFor(library, both, [], strings)).toBe('`library.unreadable` changed');
    const other = { ...shot({ tags: [] }, 'Other'), strings: ['app.title'] };
    expect(reasonFor(other, both, [], strings)).toBe('`src/web/style.css` changed (shared)');
  });
});

describe('rows, comment and gallery', () => {
  const manifest: Manifest = {
    complete: true,
    shots: [
      { ...shot(), size: '1024x640' },
      shot(),
      shot({ file: 'tests/e2e/shell.spec.ts', tags: ['@editor'] }, 'Shell | editor <b>'),
    ],
  };
  const changes = changed([['tests/e2e/library.spec.ts', [21]]]);

  it('puts both sizes in one row, highlighted rows first', () => {
    const all = rows(manifest, changes, []);
    expect(all.map((row) => [row.title, row.reason, [...row.bySize.keys()]])).toEqual([
      ['Library, first run', 'test changed', ['1024x640', '1280x800']],
      ['Shell | editor <b>', null, ['1280x800']],
    ]);
  });

  it('writes a comment with links into the gallery for highlighted rows only', () => {
    const md = commentMarkdown(rows(manifest, changes, []), manifest, {
      head: 'abcdef1234',
      runUrl: 'https://github.com/o/r/actions/runs/1',
    });
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain('from `abcdef1`');
    expect(md).toContain(
      `| Library, first run | [screenshot](${GALLERY_PLACEHOLDER}#library-first-run-1280x800) | [screenshot](${GALLERY_PLACEHOLDER}#library-first-run-1024x640) | test changed |`,
    );
    expect(md).not.toContain('Shell');
    expect(md).toContain('has all 2');
  });

  it('says when nothing changed or tests failed', () => {
    const md = commentMarkdown(rows(manifest, new Map(), []), { ...manifest, complete: false }, {});
    expect(md).toContain('No screens changed');
    expect(md).toContain('some screenshots may be missing');
  });

  it('escapes titles in the comment and the gallery', () => {
    expect(escapeCell('a | b <i>\nc')).toBe('a \\| b \\<i\\> c');
    const html = galleryHtml(rows(manifest, changes, []), manifest, () => Buffer.from('png'), {});
    expect(html).toContain('Shell | editor &lt;b&gt;');
    expect(html).not.toContain('<b>');
    expect(html).toContain('id="library-first-run-1024x640"');
    expect(html).toContain('data:image/png;base64,');
    // Sized up front, so a #fragment link lands on its image after the images decode.
    expect(html).toContain('width="1280" height="800"');
    expect(html).not.toContain('loading="lazy"');
  });
});

it('opens the CI run in a new tab', () => {
  const html = galleryHtml([], { complete: true, shots: [] }, () => Buffer.from(''), {
    runUrl: 'https://github.com/o/r/actions/runs/1',
  });
  expect(html).toContain('target="_blank" rel="noopener">CI run</a>');
});

describe('earlier commits', () => {
  const manifest: Manifest = { complete: true, shots: [shot()] };
  const all = rows(manifest, new Map(), []);
  const run = (n: number) => `https://github.com/o/r/actions/runs/${n}`;
  const gallery = (n: number) => `https://github.com/o/r/actions/runs/${n}/artifacts/${n}`;
  const sha = (c: string) => c.repeat(40);

  /** The comment as CI posts it: placeholder filled in. */
  const posted = (head: string, n: number, earlier = '') =>
    commentMarkdown(all, manifest, {
      head,
      runUrl: run(n),
      earlier: earlier ? earlierVersions(earlier, head) : [],
    }).replaceAll(GALLERY_PLACEHOLDER, gallery(n));

  it('lists each replaced commit, newest first, and says the comment was updated', () => {
    const first = posted(sha('a'), 1);
    expect(first).not.toContain('Edit');
    expect(first).not.toContain('Earlier commits');
    const second = posted(sha('b'), 2, first);
    const third = posted(sha('c'), 3, second);
    expect(third).toContain('**Edit:** updated for `ccccccc` (previously `bbbbbbb`).');
    expect(third).toContain('<details><summary>Earlier commits (2)</summary>');
    expect(third.indexOf('`bbbbbbb`')).toBeLessThan(third.lastIndexOf('`aaaaaaa`'));
    expect(third).toContain(`| \`aaaaaaa\` | [gallery](${gallery(1)}) | [run](${run(1)}) |`);
  });

  it('keeps 64-digit SHA-256 commit hashes', () => {
    const long = 'd'.repeat(64);
    expect(earlierVersions(posted(long, 1), sha('b')).map((v) => v.head)).toEqual([long]);
  });

  it('replaces the entry when the same commit runs again', () => {
    const second = posted(sha('b'), 2, posted(sha('a'), 1));
    expect(earlierVersions(second, sha('b')).map((v) => v.head)).toEqual([sha('a')]);
  });

  it('reads a comment written before the hidden history line', () => {
    const old = `<!-- screenshots -->\nTaken by the e2e tests from \`aaaaaaa\` in [this run](${run(1)}). The [gallery](${gallery(1)}) has all 6.`;
    expect(earlierVersions(old, sha('b'))).toEqual([
      { head: 'aaaaaaa', run: run(1), gallery: gallery(1) },
    ]);
  });

  it('drops anything that is not a commit and GitHub links', () => {
    const bad = `<!-- screenshots-data ${JSON.stringify({
      head: 'abc1234',
      run: 'https://evil.example/x',
      gallery: gallery(1),
      earlier: [
        { head: 'zz', run: run(1), gallery: gallery(1) },
        { head: 'abc1235', run: `${run(1)} -->`, gallery: gallery(1) },
      ],
    })} -->`;
    expect(earlierVersions(bad, sha('b'))).toEqual([]);
    expect(earlierVersions('no data', sha('b'))).toEqual([]);
    expect(earlierVersions('<!-- screenshots-data {not json -->', sha('b'))).toEqual([]);
  });
});

describe('parseArgs', () => {
  it('reads options and splits label lists', () => {
    expect(
      parseArgs(['--base', 'HEAD^1', '--label', 'ui\nscreenshots:all', '--head', 'abc']),
    ).toEqual({ base: 'HEAD^1', labels: ['ui', 'screenshots:all'], head: 'abc' });
    expect(() => parseArgs(['--base'])).toThrow(/Usage/);
    expect(() => parseArgs(['--nope', 'x'])).toThrow(/Unknown/);
  });
});

describe('combineManifests', () => {
  const at = (size: string, complete = true): Manifest => ({
    complete,
    shots: [
      {
        kind: 'screen',
        title: 'Library',
        size,
        image: `library-${size}.png`,
        test: { file: 'tests/e2e/library.spec.ts', line: 1, title: 'Library', tags: [] },
      },
    ],
  });

  it('joins every size’s screenshots', () => {
    const all = combineManifests(
      new Map([
        ['1024x640', at('1024x640')],
        ['1280x800', at('1280x800')],
      ]),
    );
    expect(all.shots.map((s) => s.image)).toEqual(['library-1024x640.png', 'library-1280x800.png']);
    expect(all.complete).toBe(true);
  });

  it('is incomplete when a size’s run failed', () => {
    const all = combineManifests(
      new Map([
        ['1280x800', at('1280x800')],
        ['1024x640', at('1024x640', false)],
      ]),
    );
    expect(all.complete).toBe(false);
  });

  it('is incomplete when a size has no manifest at all', () => {
    expect(combineManifests(new Map([['1280x800', at('1280x800')]])).complete).toBe(false);
  });
});
