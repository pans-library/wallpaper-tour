import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { heicCommand } from '../../src/shared/heic-command.ts';

describe('the command that builds the HEIC', () => {
  it('reads the export and writes next to its folder', () => {
    expect(heicCommand('/Users/me/tours', 'frame-1-tour')).toBe(
      'wallpapper -i /Users/me/tours/exports/frame-1-tour/wallpapper.json ' +
        '-o /Users/me/tours/exports/frame-1-tour.heic',
    );
  });

  it.each(['/Volumes/My Disk/tours', "/Users/me/it's $HOME `here`", '/Users/me/Büro (2)'])(
    'keeps %s whole in a real shell',
    (workspace) => {
      // The shell runs a stand-in for wallpapper that prints each argument on its own line.
      const script = `wallpapper() { printf '%s\\n' "$@"; }\n${heicCommand(workspace, 'a-tour')}`;
      const args = execFileSync('/bin/sh', ['-c', script], { encoding: 'utf8' }).trim().split('\n');
      expect(args).toEqual([
        '-i',
        `${workspace}/exports/a-tour/wallpapper.json`,
        '-o',
        `${workspace}/exports/a-tour.heic`,
      ]);
    },
  );
});
