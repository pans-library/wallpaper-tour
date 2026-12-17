/**
 * Every UI test in the e2e suite says which screen it covers, with a tag named after a file in
 * src/web/screens/ (`@library`, `@editor`, …), or `@app` for the app frame rather than one
 * screen. The PR screenshots comment highlights a screen's tests when its code changes, so an
 * untagged test would quietly drop out of review.
 *
 * The tile and server projects test the backend through a browser and carry no screen tag.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Projects that test the server and tile caches, not a screen. */
const SYSTEM_PROJECTS = new Set(['tiles', 'server-in-browser', 'tile-perf']);
/** For tests of the app frame (routing, favicon, overflow) rather than one screen. */
const APP_TAG = 'app';

interface ListedSuite {
  file?: string;
  specs?: { title: string; tags: string[]; tests: { projectName: string }[] }[];
  suites?: ListedSuite[];
}

function listTests(): { file: string; title: string; tags: string[]; projects: string[] }[] {
  const out = execFileSync('npx', ['playwright', 'test', '--list', '--reporter=json'], {
    encoding: 'utf8',
    env: { ...process.env, SCREENS: '', TILE_PERF: '' },
    maxBuffer: 64 * 1024 * 1024,
  });
  const report = JSON.parse(out) as { suites: ListedSuite[] };
  const tests: { file: string; title: string; tags: string[]; projects: string[] }[] = [];
  const walk = (suite: ListedSuite, file: string) => {
    for (const spec of suite.specs ?? []) {
      tests.push({
        file,
        title: spec.title,
        tags: spec.tags,
        projects: spec.tests.map((t) => t.projectName),
      });
    }
    for (const child of suite.suites ?? []) walk(child, child.file ?? file);
  };
  for (const suite of report.suites) walk(suite, suite.file ?? '');
  return tests;
}

describe('e2e tags', () => {
  it('every UI test is tagged with the screen it covers', { timeout: 60_000 }, () => {
    const screens = new Set(
      readdirSync('src/web/screens')
        .filter((file) => file.endsWith('.ts'))
        .map((file) => file.slice(0, -3)),
    );
    const tests = listTests();
    expect(tests.length).toBeGreaterThan(0);
    const untagged = tests
      .filter((test) => test.projects.some((project) => !SYSTEM_PROJECTS.has(project)))
      .filter((test) => !test.tags.some((tag) => tag === APP_TAG || screens.has(tag)))
      .map((test) => `${test.file} › ${test.title}`);
    expect(untagged, `tag these with a screen (or @${APP_TAG})`).toEqual([]);
  });
});
