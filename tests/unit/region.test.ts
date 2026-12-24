import { describe, expect, it } from 'vitest';
import { levelFor, levelStep, placeTile, tilesCovering } from '../../src/shared/tiles/region.ts';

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

describe('placeTile', () => {
  // Frames whose tiles land between pixels at this size, on an image of 6000 × 4000.
  const rects = [
    { x: 1111, y: 777, w: 3333, h: 1875 },
    { x: 2667, y: 2125, w: 3333, h: 1875 },
    { x: 7, y: 13, w: 1493, h: 840 },
  ];
  const [WIDTH, HEIGHT] = [1277, 718];

  /** How many tiles cover each pixel along one axis. */
  const cover = (spans: Map<number, [number, number]>, length: number) => {
    const count = new Array<number>(length).fill(0);
    for (const [from, size] of spans.values())
      for (let i = Math.max(0, from); i < Math.min(length, from + size); i++) count[i]!++;
    return count;
  };

  it.each([0, 1])('covers every pixel exactly once, with an overlap of %i', (overlap) => {
    const p = { ...P, overlap };
    for (const rect of rects) {
      const level = levelFor(rect.w, WIDTH, p.maxLevel);
      const step = levelStep(level, p.maxLevel);
      const size = (index: number, full: number) =>
        Math.min(p.tileSize + overlap, Math.ceil(full / step) - index * p.tileSize) +
        (index > 0 ? overlap : 0);
      const columns = new Map<number, [number, number]>();
      const rows = new Map<number, [number, number]>();
      for (const piece of tilesCovering(rect, level, p)) {
        const tile = { width: size(piece.col, p.width), height: size(piece.row, p.height) };
        const at = placeTile(piece, tile, rect, WIDTH, HEIGHT, p);
        expect([at.dx, at.dy, at.dw, at.dh].every(Number.isInteger)).toBe(true);
        expect(at.sx + at.sw).toBeLessThanOrEqual(tile.width);
        columns.set(piece.col, [at.dx, at.dw]);
        rows.set(piece.row, [at.dy, at.dh]);
      }
      expect(columns.size).toBeGreaterThan(1);
      expect(new Set(cover(columns, WIDTH))).toEqual(new Set([1]));
      expect(new Set(cover(rows, HEIGHT))).toEqual(new Set([1]));
    }
  });
});
