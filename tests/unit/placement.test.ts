import { describe, expect, it } from 'vitest';
import { overlaps, placeClear } from '../../src/web/editor/placement.ts';

const AREA = { x: 0, y: 0, w: 1280, h: 800 };
const MINIMAP = { x: 1064, y: 16, w: 200, h: 124 };
const FILMSTRIP = { x: 400, y: 720, w: 480, h: 64 };

describe('placeClear', () => {
  it('leaves a box that is inside and clear where it is', () => {
    const box = { x: 300, y: 300, w: 100, h: 30 };
    expect(placeClear(box, [MINIMAP, FILMSTRIP], AREA)).toEqual(box);
  });

  it('keeps a box inside the area', () => {
    expect(placeClear({ x: -50, y: 790, w: 100, h: 30 }, [], AREA)).toEqual({
      x: 8,
      y: 762,
      w: 100,
      h: 30,
    });
  });

  it('steps a box off an island by the shortest way that stays clear', () => {
    // Under the minimap's left part: stepping down past it is shortest.
    const placed = placeClear({ x: 1100, y: 100, w: 96, h: 32 }, [MINIMAP, FILMSTRIP], AREA);
    expect(overlaps(placed, MINIMAP)).toBe(false);
    expect(placed).toEqual({ x: 1100, y: 144, w: 96, h: 32 });

    const above = placeClear({ x: 500, y: 730, w: 200, h: 26 }, [MINIMAP, FILMSTRIP], AREA);
    expect(overlaps(above, FILMSTRIP)).toBe(false);
    expect(above.y + above.h).toBeLessThanOrEqual(FILMSTRIP.y);
  });

  it('stays inside the area when nothing nearby is clear', () => {
    const wall = { x: 0, y: 0, w: 1280, h: 800 };
    const placed = placeClear({ x: 10, y: 10, w: 50, h: 20 }, [wall], AREA);
    expect(placed.x).toBeGreaterThanOrEqual(8);
    expect(placed.y).toBeGreaterThanOrEqual(8);
  });
});
