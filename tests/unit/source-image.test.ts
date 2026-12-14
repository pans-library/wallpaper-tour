import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { validateTour } from '../../src/shared/tour/rules.ts';
import {
  closeTo,
  expectedColour,
  makeSourceImage,
  pixelAt,
  type SourceFormat,
} from '../helpers/source-image.ts';

describe('generated source image (#93)', () => {
  it('encodes position: hue across x, brightness down y', () => {
    // Red, near full brightness, at the top left
    expect(expectedColour(0, 0, 300, 100)).toEqual([254, 2, 0]);
    const [r, g, b] = expectedColour(299, 99, 300, 100);
    expect(Math.max(r, g, b)).toBeLessThan(80);
    expect(expectedColour(10, 5, 300, 100)).not.toEqual(expectedColour(5, 10, 300, 100));
  });

  it.each(['tif', 'png', 'jpg'] as SourceFormat[])('writes a %s that reads back', async (fmt) => {
    const dir = await mkdtemp(join(tmpdir(), 'wt-src-'));
    try {
      const file = await makeSourceImage(dir, 200, 120, fmt);
      expect(await sharp(file).metadata()).toMatchObject({ width: 200, height: 120 });
      for (const [x, y] of [
        [20, 20],
        [100, 60],
        [180, 100],
      ] as const) {
        expect(closeTo(await pixelAt(file, x, y), expectedColour(x, y, 200, 120))).toBe(true);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('has a valid fixture tour sized to match', async () => {
    const tour = JSON.parse(await readFile('tests/fixtures/tours/pixel-grid.json', 'utf8'));
    const { issues } = validateTour(tour);
    expect(issues).toEqual([]);
    expect(tour.source).toMatchObject({ width: 2000, height: 1200 });
  });
});
