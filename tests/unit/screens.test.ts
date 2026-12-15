import { describe, expect, it } from 'vitest';
import {
  ALL_LABEL,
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
