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

/** Where one tile goes in a picture: the part of the tile to use, and whole pixels to fill. */
export interface TilePlacement {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Places a tile in a `width` × `height` picture of `rect`. Its edges are rounded to whole pixels,
 * and tiles that meet round the same edge, so they meet exactly. Drawn at fractions of a pixel,
 * both tiles would only partly cover the pixels between them, and the background would show
 * through as a line. `tile` is the tile image's own size; its overlap is left out.
 */
export function placeTile(
  piece: Pick<TilePiece, 'col' | 'row' | 'step'>,
  tile: { width: number; height: number },
  rect: Rect,
  width: number,
  height: number,
  p: Pick<Pyramid, 'tileSize' | 'overlap'>,
): TilePlacement {
  const axis = (index: number, size: number, from: number, scale: number) => {
    const skip = index > 0 ? p.overlap : 0;
    const used = Math.min(p.tileSize, size - skip);
    const start = index * p.tileSize;
    const edge = (at: number) => Math.round((at * piece.step - from) * scale);
    const near = edge(start);
    return { skip, used, near, length: edge(start + used) - near };
  };
  const x = axis(piece.col, tile.width, rect.x, width / rect.w);
  const y = axis(piece.row, tile.height, rect.y, height / rect.h);
  return {
    sx: x.skip,
    sy: y.skip,
    sw: x.used,
    sh: y.used,
    dx: x.near,
    dy: y.near,
    dw: x.length,
    dh: y.length,
  };
}
