import { describe, expect, it } from 'vitest';
import {
  centreOf,
  corners,
  frameAt,
  maxWidth,
  moveFrame,
  moveRect,
  nextFrameId,
  rectAround,
  rectFromDrag,
  reshape,
} from '../../src/shared/tour/frames.ts';
import { ASPECT_TOLERANCE_PX, heightForWidth } from '../../src/shared/tour/rules.ts';
import type { Rect } from '../../src/shared/tour/types.ts';

const FIVE_K = { width: 5120, height: 2880 };
const MBP14 = { width: 3024, height: 1964 };
const SOURCE = { width: 20_000, height: 12_000 };

function expectValid(rect: Rect, output = FIVE_K, source = SOURCE) {
  expect(Number.isInteger(rect.x) && Number.isInteger(rect.y)).toBe(true);
  expect(Math.abs(rect.h - heightForWidth(rect.w, output))).toBeLessThanOrEqual(
    ASPECT_TOLERANCE_PX,
  );
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.w).toBeLessThanOrEqual(source.width);
  expect(rect.y + rect.h).toBeLessThanOrEqual(source.height);
}

describe('frame geometry', () => {
  it('centres a frame at the output aspect ratio', () => {
    const rect = rectAround({ x: 10_000, y: 6_000 }, 5120, FIVE_K, SOURCE);
    expect(rect).toEqual({ x: 7440, y: 4560, w: 5120, h: 2880 });
  });

  it('moves a frame inside the source rather than cutting it', () => {
    const rect = rectAround({ x: 100, y: 11_900 }, 5120, FIVE_K, SOURCE);
    expect(rect).toMatchObject({ x: 0, w: 5120, h: 2880 });
    expect(rect.y + rect.h).toBe(SOURCE.height);
  });

  it('shrinks a frame that is bigger than the source', () => {
    const narrow = { width: 3000, height: 9000 };
    const rect = rectAround({ x: 1500, y: 4500 }, 50_000, FIVE_K, narrow);
    expect(rect.w).toBe(maxWidth(FIVE_K, narrow));
    expectValid(rect, FIVE_K, narrow);
  });

  it('reshapes around the centre, keeping about the same area', () => {
    const before = rectAround({ x: 8000, y: 5000 }, 6000, FIVE_K, SOURCE);
    const after = reshape(before, MBP14, SOURCE);
    expectValid(after, MBP14);
    const c0 = centreOf(before);
    const c1 = centreOf(after);
    expect(Math.abs(c1.x - c0.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(c1.y - c0.y)).toBeLessThanOrEqual(1);
    expect((after.w * after.h) / (before.w * before.h)).toBeCloseTo(1, 2);
    // Back again lands close to where it started.
    const back = reshape(after, FIVE_K, SOURCE);
    expect(Math.abs(back.w - before.w)).toBeLessThanOrEqual(2);
  });

  describe('drawing by drag', () => {
    const start = { x: 5000, y: 5000 };

    it('grows from the start corner in any direction, locked to the output', () => {
      for (const [dx, dy] of [
        [1600, 900],
        [-1600, 900],
        [1600, -900],
        [-1600, -900],
      ] as const) {
        const rect = rectFromDrag(start, { x: start.x + dx, y: start.y + dy }, FIVE_K, SOURCE);
        expectValid(rect);
        expect(rect.w).toBe(1600);
        // The start point stays a corner: on the left or right edge, the top or bottom edge.
        expect(dx > 0 ? rect.x : rect.x + rect.w).toBe(start.x);
        expect(dy > 0 ? rect.y : rect.y + rect.h).toBe(start.y);
      }
    });

    it('covers the pointer when the drag is taller than the ratio', () => {
      const rect = rectFromDrag(start, { x: 5100, y: 6000 }, FIVE_K, SOURCE);
      expect(rect.h).toBeGreaterThanOrEqual(1000);
      expect(rect.w).toBe(Math.round((1000 * 5120) / 2880));
    });

    it('with Shift, draws from the centre', () => {
      const centre = { x: 5000, y: 5000 };
      const rect = rectFromDrag(centre, { x: 5800, y: 5100 }, FIVE_K, SOURCE, { fromCentre: true });
      expect(rect.w).toBe(1600);
      expect(centreOf(rect)).toEqual(centre);
    });
  });

  it('gives each new frame the next id, never reusing one', () => {
    expect(nextFrameId([])).toBe('f01');
    expect(nextFrameId([{ id: 'f01' }, { id: 'f07' }, { id: 'custom' }])).toBe('f08');
    expect(nextFrameId([{ id: 'f99' }])).toBe('f100');
  });
});

describe('frameAt', () => {
  const frames = [
    { id: 'f01', rect: { x: 0, y: 0, w: 100, h: 50 } },
    { id: 'f02', rect: { x: 80, y: 40, w: 100, h: 50 } },
  ];

  it('finds the frame under a point, edges included', () => {
    expect(frameAt(frames, { x: 10, y: 10 })?.id).toBe('f01');
    expect(frameAt(frames, { x: 100, y: 0 })?.id).toBe('f01');
    expect(frameAt(frames, { x: 180, y: 90 })?.id).toBe('f02');
  });

  it('picks the later frame where two overlap, since it is drawn on top', () => {
    expect(frameAt(frames, { x: 90, y: 45 })?.id).toBe('f02');
  });

  it('finds nothing outside every frame', () => {
    expect(frameAt(frames, { x: 150, y: 10 })).toBeUndefined();
    expect(frameAt([], { x: 0, y: 0 })).toBeUndefined();
  });
});

describe('moveRect', () => {
  const rect = { x: 100, y: 100, w: 1920, h: 1080 };

  it('moves by whole source pixels and keeps the size', () => {
    expect(moveRect(rect, 10.4, -20.6, SOURCE)).toEqual({ x: 110, y: 79, w: 1920, h: 1080 });
  });

  it('stops at the edges rather than shrinking', () => {
    expect(moveRect(rect, -500, -500, SOURCE)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    const far = moveRect(rect, 1e6, 1e6, SOURCE);
    expect(far).toEqual({ x: SOURCE.width - 1920, y: SOURCE.height - 1080, w: 1920, h: 1080 });
  });
});

describe('corners', () => {
  it('lists the corners clockwise from top left', () => {
    expect(corners({ x: 1, y: 2, w: 10, h: 5 })).toEqual([
      { x: 1, y: 2 },
      { x: 11, y: 2 },
      { x: 11, y: 7 },
      { x: 1, y: 7 },
    ]);
  });
});

describe('moveFrame', () => {
  const frames = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ids = (list: { id: string }[]) => list.map((f) => f.id).join('');

  it('puts the frame at the position counted without it', () => {
    expect(ids(moveFrame(frames, 'a', 3))).toBe('bcda');
    expect(ids(moveFrame(frames, 'd', 0))).toBe('dabc');
    expect(ids(moveFrame(frames, 'b', 2))).toBe('acbd');
  });

  it('keeps the order for an unknown id or a position out of range, and never mutates', () => {
    expect(ids(moveFrame(frames, 'x', 1))).toBe('abcd');
    expect(ids(moveFrame(frames, 'a', 4))).toBe('abcd');
    expect(ids(moveFrame(frames, 'a', -1))).toBe('abcd');
    expect(ids(frames)).toBe('abcd');
  });
});
