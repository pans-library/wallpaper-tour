import { describe, expect, it } from 'vitest';
import { levelFor, levelStep, tilesCovering } from '../../src/shared/tiles/region.ts';

// 6000 × 4000 needs 13 levels above 1 × 1: 2^13 = 8192 ≥ 6000.
const P = { width: 6000, height: 4000, maxLevel: 13, tileSize: 512, overlap: 0 };

describe('levelFor', () => {
  it('picks the coarsest level with enough pixels', () => {
    // 2560 source px wide, 160 wanted: 2560 / 16 = 160 at level 13 - 4.
    expect(levelFor(2560, 160, 13)).toBe(9);
    expect(2560 / levelStep(9, 13)).toBeGreaterThanOrEqual(160);
    expect(2560 / levelStep(8, 13)).toBeLessThan(160);
  });

  it('uses full size when even that is too small', () => {
    expect(levelFor(100, 400, 13)).toBe(13);
  });
});

describe('tilesCovering', () => {
  it('finds the one tile under a small region at full size', () => {
    expect(tilesCovering({ x: 10, y: 10, w: 100, h: 50 }, 13, P)).toEqual([
      { level: 13, col: 0, row: 0, x: 0, y: 0, step: 1 },
    ]);
  });

  it('finds every tile a region crosses, row by row, with their source positions', () => {
    const pieces = tilesCovering({ x: 500, y: 600, w: 600, h: 100 }, 13, P);
    expect(pieces.map((t) => [t.col, t.row])).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(pieces[1]).toMatchObject({ x: 512, y: 512 });
  });

  it('scales positions at coarser levels and stops at the last tile', () => {
    // Level 11: 4 source px per pixel, 1500 × 1000, so 3 × 2 tiles.
    const all = tilesCovering({ x: 0, y: 0, w: 6000, h: 4000 }, 11, P);
    expect(all).toHaveLength(6);
    expect(all.at(-1)).toMatchObject({ col: 2, row: 1, x: 4096, y: 2048, step: 4 });
  });

  it('starts tiles after the first one overlap pixels early', () => {
    const [, second] = tilesCovering({ x: 0, y: 0, w: 1000, h: 10 }, 13, { ...P, overlap: 1 });
    expect(second).toMatchObject({ col: 1, x: 511 });
  });
});
