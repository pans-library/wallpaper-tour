/**
 * Which Deep Zoom tiles cover a region of the source, at the coarsest level that still has
 * enough pixels for a picture of a given width. Used to draw frame thumbnails from the tile
 * cache, so a thumbnail never reads the (possibly huge) source image. No Node imports: the
 * editor uses it.
 */
import type { Rect } from '../tour/types.ts';

export interface Pyramid {
  /** Full-size image, in source pixels. */
  width: number;
  height: number;
  /** The level that is the full-size image; level 0 is 1 × 1. */
  maxLevel: number;
  tileSize: number;
  overlap: number;
}

export interface TilePiece {
  level: number;
  col: number;
  row: number;
  /** The tile's top left, in source pixels, overlap included. */
  x: number;
  y: number;
  /** Source pixels per pixel of this level. */
  step: number;
}

/** Source pixels per pixel at `level`. */
export function levelStep(level: number, maxLevel: number): number {
  return 2 ** (maxLevel - level);
}

/** The coarsest level where a rect `width` source pixels wide is at least `want` pixels wide. */
export function levelFor(width: number, want: number, maxLevel: number): number {
  for (let level = 0; level <= maxLevel; level++) {
    if (width / levelStep(level, maxLevel) >= want) return level;
  }
  return maxLevel;
}

/** The tiles at `level` that `rect` (source pixels) touches, row by row. */
export function tilesCovering(rect: Rect, level: number, p: Pyramid): TilePiece[] {
  const step = levelStep(level, p.maxLevel);
  const levelW = Math.ceil(p.width / step);
  const levelH = Math.ceil(p.height / step);
  const cols = Math.ceil(levelW / p.tileSize);
  const rows = Math.ceil(levelH / p.tileSize);
  const span = (from: number, size: number, count: number) => {
    const first = Math.max(0, Math.floor(from / step / p.tileSize));
    const last = Math.min(count - 1, Math.floor((from + size - 1) / step / p.tileSize));
    return { first, last };
  };
  const c = span(rect.x, rect.w, cols);
  const r = span(rect.y, rect.h, rows);
  const pieces: TilePiece[] = [];
  for (let row = r.first; row <= r.last; row++) {
    for (let col = c.first; col <= c.last; col++) {
      pieces.push({
        level,
        col,
        row,
        x: (col * p.tileSize - (col > 0 ? p.overlap : 0)) * step,
        y: (row * p.tileSize - (row > 0 ? p.overlap : 0)) * step,
        step,
      });
    }
  }
  return pieces;
}
