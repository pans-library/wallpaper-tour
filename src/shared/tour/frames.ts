/**
 * Frame geometry: rects in source pixels, always at the output's aspect ratio (height from
 * width, as the rules check it), kept inside the source. No Node imports: the editor uses it.
 */
import { heightForWidth } from './rules.ts';
import type { Frame, Output, Rect, Source } from './types.ts';

type Size = Pick<Output, 'width' | 'height'>;
type Bounds = Pick<Source, 'width' | 'height'>;

export interface Point {
  x: number;
  y: number;
}

/** The widest frame that fits in the source at the output's aspect ratio. */
export function maxWidth(output: Size, source: Bounds): number {
  const byHeight = Math.floor((source.height * output.width) / output.height);
  let w = Math.max(1, Math.min(source.width, byHeight));
  // Rounding the height can push it one pixel past the source; step back until it fits.
  while (w > 1 && heightForWidth(w, output) > source.height) w--;
  return w;
}

/**
 * A frame of width `w` centred on `centre`, at the output's aspect ratio. It is made smaller if
 * it can't fit in the source, then moved, not cut, to lie inside it.
 */
export function rectAround(centre: Point, w: number, output: Size, source: Bounds): Rect {
  const width = Math.max(1, Math.min(Math.round(w), maxWidth(output, source)));
  const height = Math.max(1, heightForWidth(width, output));
  const x = clamp(Math.round(centre.x - width / 2), 0, source.width - width);
  const y = clamp(Math.round(centre.y - height / 2), 0, source.height - height);
  return { x, y, w: width, h: height };
}

export function centreOf(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

/**
 * The frame reshaped for a new output size: the same centre and about the same area, so the
 * frame covers much the same part of the image at much the same scale.
 */
export function reshape(rect: Rect, output: Size, source: Bounds): Rect {
  const area = rect.w * rect.h;
  const w = Math.sqrt((area * output.width) / output.height);
  return rectAround(centreOf(rect), w, output, source);
}

/**
 * The frame a drag draws, from where it started to where the pointer is now, in source pixels.
 * The aspect ratio is locked: the box grows to cover the pointer in both directions. With
 * `fromCentre` (Shift) the start point is the frame's centre rather than a corner.
 */
export function rectFromDrag(
  start: Point,
  current: Point,
  output: Size,
  source: Bounds,
  { fromCentre = false } = {},
): Rect {
  const aspect = output.width / output.height;
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const reach = fromCentre ? 2 : 1;
  const w = Math.max(Math.abs(dx) * reach, Math.abs(dy) * reach * aspect, 1);
  if (fromCentre) return rectAround(start, w, output, source);
  const h = w / aspect;
  const centre = {
    x: start.x + (Math.sign(dx) || 1) * (w / 2),
    y: start.y + (Math.sign(dy) || 1) * (h / 2),
  };
  return rectAround(centre, w, output, source);
}

/** The next unused id in the `f01`, `f02`… sequence. Ids never change once given. */
export function nextFrameId(frames: readonly Pick<Frame, 'id'>[]): string {
  let n = 0;
  for (const { id } of frames) {
    const match = /^f(\d+)$/.exec(id);
    if (match) n = Math.max(n, Number(match[1]));
  }
  return `f${String(n + 1).padStart(2, '0')}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * The frame under `point` (source pixels), or undefined. Later frames are drawn on top, so
 * where frames overlap the last one in the list wins.
 */
export function frameAt<F extends Pick<Frame, 'rect'>>(
  frames: readonly F[],
  point: Point,
): F | undefined {
  for (let i = frames.length - 1; i >= 0; i--) {
    const { rect } = frames[i]!;
    if (
      point.x >= rect.x &&
      point.x <= rect.x + rect.w &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.h
    ) {
      return frames[i];
    }
  }
  return undefined;
}

/** The frame moved by (`dx`, `dy`) source pixels, its size kept, stopped at the source's edges. */
export function moveRect(rect: Rect, dx: number, dy: number, source: Bounds): Rect {
  return {
    ...rect,
    x: clamp(Math.round(rect.x + dx), 0, source.width - rect.w),
    y: clamp(Math.round(rect.y + dy), 0, source.height - rect.h),
  };
}

/** A frame's corners, clockwise from top left. Corner `i`'s opposite is `(i + 2) % 4`. */
export function corners(rect: Rect): [Point, Point, Point, Point] {
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;
  return [
    { x: rect.x, y: rect.y },
    { x: right, y: rect.y },
    { x: right, y: bottom },
    { x: rect.x, y: bottom },
  ];
}

/**
 * The frames with `id` moved to position `to`, counted without it, so `to` is where it ends up.
 * An unknown id or a position out of range leaves the order as it was.
 */
export function moveFrame<F extends Pick<Frame, 'id'>>(
  frames: readonly F[],
  id: string,
  to: number,
): F[] {
  const frame = frames.find((f) => f.id === id);
  const rest = frames.filter((f) => f.id !== id);
  if (!frame || to < 0 || to > rest.length) return [...frames];
  rest.splice(to, 0, frame);
  return rest;
}

/**
 * The still a dynamic wallpaper shows before its schedule takes over: the frame marked primary,
 * or the first frame when none is. Only a dynamic wallpaper uses it, so an unmarked tour is
 * complete as it is, and nothing is written to the tour until someone picks a frame. In a file
 * edited by hand to mark several, the first of them counts.
 */
export function primaryFrame<T extends Pick<Frame, 'isPrimary'>>(
  frames: readonly T[],
): T | undefined {
  return frames.find((f) => f.isPrimary === true) ?? frames[0];
}
