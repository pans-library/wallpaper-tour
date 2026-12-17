import { describe, expect, it } from 'vitest';
import { EDGE_MARGIN, edgePush } from '../../src/web/editor/edge-pan.ts';

describe('edgePush', () => {
  const W = 1280;
  const H = 800;

  it("doesn't push away from the edges", () => {
    expect(edgePush(W / 2, H / 2, W, H)).toEqual({ x: 0, y: 0 });
    expect(edgePush(EDGE_MARGIN, H - EDGE_MARGIN, W, H)).toEqual({ x: 0, y: 0 });
  });

  it('pushes toward the nearest edges, harder closer in', () => {
    const near = edgePush(10, H / 2, W, H);
    const nearer = edgePush(2, H / 2, W, H);
    expect(near.x).toBeLessThan(0);
    expect(nearer.x).toBeLessThan(near.x);
    expect(edgePush(W - 5, H - 5, W, H).x).toBeGreaterThan(0);
    expect(edgePush(W - 5, H - 5, W, H).y).toBeGreaterThan(0);
    expect(edgePush(W / 2, 3, W, H)).toMatchObject({ x: 0 });
    expect(edgePush(W / 2, 3, W, H).y).toBeLessThan(0);
  });

  it('pushes at full speed, no more, at or past the edge', () => {
    expect(edgePush(0, H / 2, W, H).x).toBe(-1);
    expect(edgePush(-200, H / 2, W, H).x).toBe(-1);
    expect(edgePush(W + 200, H / 2, W, H).x).toBe(1);
  });

  it('keeps the middle still in a narrow area', () => {
    expect(edgePush(50, 50, 100, 100)).toEqual({ x: 0, y: 0 });
  });
});
