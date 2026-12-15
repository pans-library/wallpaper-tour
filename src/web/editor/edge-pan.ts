/**
 * Edge panning: while a frame is being drawn, holding the pointer near an edge of the image
 * area scrolls the view that way, so a frame can grow past what's on screen. The push ramps
 * from nothing at the margin's inner side to full speed at the edge and beyond.
 */

/** How far in from each edge, in screen pixels, the push starts. */
export const EDGE_MARGIN = 48;

/** Full-speed scrolling, in screen pixels per second. */
export const EDGE_SPEED = 900;

export interface Push {
  /** -1 (full speed left or up) to 1 (right or down); 0 means no push. */
  x: number;
  y: number;
}

/** The push for a pointer at (`x`, `y`) inside an area `width` × `height`, both in pixels. */
export function edgePush(
  x: number,
  y: number,
  width: number,
  height: number,
  margin = EDGE_MARGIN,
): Push {
  return { x: axis(x, width, margin), y: axis(y, height, margin) };
}

function axis(at: number, size: number, margin: number): number {
  // A narrow area gets a narrower margin, so the middle never pushes.
  const m = Math.min(margin, size / 4);
  if (m <= 0) return 0;
  if (at < m) return -Math.min(1, (m - at) / m);
  if (at > size - m) return Math.min(1, (at - (size - m)) / m);
  return 0;
}
