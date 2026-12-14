import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { validateTour } from '../../src/shared/tour/rules.ts';
import {
  serializeWallpapper,
  toWallpapper,
  TourInvalidError,
} from '../../src/shared/tour/wallpapper.ts';

const FIXTURES = 'tests/fixtures/converter';
const cases = readdirSync(FIXTURES);
const read = (path: string) => readFileSync(path, 'utf8');

describe('tour.json → wallpapper.json', () => {
  it('has fixtures', () => {
    expect(cases).toEqual(expect.arrayContaining(['design-doc', 'spread', 'manual-times']));
  });

  it.each(cases)('matches the checked-in fixture: %s', (name) => {
    const tour: unknown = JSON.parse(read(join(FIXTURES, name, 'tour.json')));
    expect(serializeWallpapper(toWallpapper(tour))).toBe(
      read(join(FIXTURES, name, 'wallpapper.json')),
    );
  });

  it('exports despite warnings', () => {
    const tour: unknown = JSON.parse(read(join(FIXTURES, 'manual-times', 'tour.json')));
    expect(validateTour(tour).issues.map((i) => i.code)).toEqual(['enlarged', 'sameHour']);
  });

  it('refuses a tour with errors', () => {
    const tour = JSON.parse(read(join(FIXTURES, 'spread', 'tour.json'))) as {
      frames: { rect: { x: number } }[];
    };
    tour.frames[1]!.rect.x = 17000; // 3200 px wide on a 20000 px source: runs off the edge
    expect(() => toWallpapper(tour)).toThrow(TourInvalidError);
    try {
      toWallpapper(tour);
    } catch (e) {
      expect((e as TourInvalidError).issues.map((i) => i.code)).toEqual(['outsideSource']);
    }
  });

  it('still exports a frame off the output aspect ratio (a warning only)', () => {
    const tour = JSON.parse(read(join(FIXTURES, 'spread', 'tour.json'))) as {
      frames: { rect: { h: number } }[];
    };
    tour.frames[1]!.rect.h += 5;
    expect(validateTour(tour).issues.map((i) => i.code)).toEqual(['aspect']);
    expect(toWallpapper(tour)).toHaveLength(4);
  });

  it('refuses something that is not a tour', () => {
    expect(() => toWallpapper({ frames: [] })).toThrow(TourInvalidError);
  });
});

const hasWallpapper = spawnSync('wallpapper', ['-v']).status === 0;

// wallpapper only runs on macOS; CI skips this, so it runs on a developer's Mac.
describe.skipIf(!hasWallpapper)('wallpapper accepts the converter output', () => {
  it.each(cases)('builds a HEIC from %s', async (name) => {
    const dir = mkdtempSync(join(tmpdir(), 'wallpaper-tour-'));
    try {
      const entries = toWallpapper(JSON.parse(read(join(FIXTURES, name, 'tour.json'))));
      for (const e of entries) {
        await sharp({ create: { width: 64, height: 36, channels: 3, background: '#203040' } })
          .png()
          .toFile(join(dir, e.fileName));
      }
      writeFileSync(join(dir, 'wallpapper.json'), serializeWallpapper(entries));
      execFileSync(
        'wallpapper',
        ['-i', join(dir, 'wallpapper.json'), '-o', join(dir, 'out.heic')],
        {
          stdio: 'pipe',
        },
      );
      const meta = execFileSync('wallpapper', ['-e', join(dir, 'out.heic')], { encoding: 'utf8' });
      expect(meta).toContain('apple_desktop:h24');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
