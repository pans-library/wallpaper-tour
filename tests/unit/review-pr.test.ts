import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  needsInstall,
  parseArgs,
  pickPort,
  prepareWorkspace,
  reviewDir,
  reviewFolders,
  UsageError,
} from '../../scripts/review-pr.ts';

describe('npm run review', () => {
  const dirs: string[] = [];
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'wt-review-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('reads a PR number and options', () => {
    expect(parseArgs(['114'])).toEqual({
      pr: 114,
      port: null,
      workspace: null,
      start: true,
      clean: false,
    });
    expect(parseArgs(['#114', '--port', '4400', '--no-start'])).toMatchObject({
      pr: 114,
      port: 4400,
      start: false,
    });
    expect(parseArgs(['--clean', '114'])).toMatchObject({ pr: 114, clean: true });
    expect(parseArgs(['--clean', 'all'])).toMatchObject({ pr: 'all', clean: true });
    expect(parseArgs(['114', '--workspace', '/tmp/ws']).workspace).toBe('/tmp/ws');
  });

  it('refuses what it can’t use', () => {
    for (const bad of [
      [],
      ['abc'],
      ['114', '--port'],
      ['114', '--port', '80'],
      ['114', '--nope'],
      ['1', '2'],
      ['all'],
      ['--clean', 'all', '3'],
    ]) {
      expect(() => parseArgs(bad), bad.join(' ')).toThrow(UsageError);
    }
  });

  it('puts each PR next to the checkout, never inside it', () => {
    expect(reviewDir('/src/wallpaper-tour', 114, {})).toBe('/src/wallpaper-tour-review/pr-114');
    expect(reviewDir('/src/wallpaper-tour', 7, { REVIEW_DIR: '/tmp/reviews' })).toBe(
      '/tmp/reviews/pr-7',
    );
  });

  it('finds every PR folder for --clean all, and nothing else', () => {
    const root = temp();
    for (const name of ['pr-110', 'pr-7', 'pr-x', 'notes']) mkdirSync(join(root, name));
    writeFileSync(join(root, 'pr-9'), 'a file, not a folder');
    expect(reviewFolders(root)).toEqual([join(root, 'pr-110'), join(root, 'pr-7')]);
    expect(reviewFolders(join(root, 'missing'))).toEqual([]);
  });

  it('takes the first free port', async () => {
    const taken = new Set([4317, 4318]);
    expect(await pickPort(4317, async (p) => !taken.has(p))).toBe(4319);
    await expect(pickPort(4317, async () => false, 3)).rejects.toThrow(/--port/);
  });

  it('installs again only when the lock file changed', () => {
    const dir = temp();
    writeFileSync(join(dir, 'package-lock.json'), '{"a":1}');
    expect(needsInstall(dir)).toBe(true);
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(
      join(dir, 'node_modules', '.review-lock'),
      createHash('sha256')
        .update(readFileSync(join(dir, 'package-lock.json')))
        .digest('hex'),
    );
    expect(needsInstall(dir)).toBe(false);
    writeFileSync(join(dir, 'package-lock.json'), '{"a":2}');
    expect(needsInstall(dir)).toBe(true);
  });

  it('links sources and tiles, and copies tours so the real ones stay untouched', () => {
    const main = temp();
    const review = temp();
    mkdirSync(join(main, 'tours', 'frame-tour'), { recursive: true });
    writeFileSync(join(main, 'tours', 'frame-tour', 'tour.json'), '{"name":"frame_1"}');
    const ws = prepareWorkspace(review, main);
    expect(lstatSync(join(ws, 'sources')).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(ws, 'tiles'))).toBe(realpathSync(join(main, 'tiles')));
    expect(lstatSync(join(ws, 'tours')).isSymbolicLink()).toBe(false);
    writeFileSync(join(ws, 'tours', 'frame-tour', 'tour.json'), '{"name":"changed"}');
    expect(readFileSync(join(main, 'tours', 'frame-tour', 'tour.json'), 'utf8')).toBe(
      '{"name":"frame_1"}',
    );
    // A second run keeps the review's own tours.
    prepareWorkspace(review, main);
    expect(readFileSync(join(ws, 'tours', 'frame-tour', 'tour.json'), 'utf8')).toBe(
      '{"name":"changed"}',
    );
  });
});
