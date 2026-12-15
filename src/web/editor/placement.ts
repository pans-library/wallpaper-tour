/**
 * Placing a small floating box (the frame label, its actions) near where it wants to be,
 * inside an area and clear of the islands (title, tools, minimap, filmstrip), which sit on top
 * and would otherwise hide it or take its clicks.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * `box` moved the least it can to lie inside `area` (keeping `inset` from its edges) and off
 * every obstacle, stepping past one obstacle at a time. If no spot nearby is clear, it stays
 * inside the area.
 */
export function placeClear(box: Box, obstacles: readonly Box[], area: Box, inset = 8): Box {
  const inside = (b: Box): Box => ({
    ...b,
    x: Math.min(Math.max(b.x, area.x + inset), area.x + area.w - b.w - inset),
    y: Math.min(Math.max(b.y, area.y + inset), area.y + area.h - b.h - inset),
  });
  const fits = (b: Box) =>
    b.x >= area.x + inset - 0.5 &&
    b.y >= area.y + inset - 0.5 &&
    b.x + b.w <= area.x + area.w - inset + 0.5 &&
    b.y + b.h <= area.y + area.h - inset + 0.5;
  const clear = (b: Box) => !obstacles.some((o) => overlaps(b, o));

  let at = inside(box);
  for (let tries = 0; tries <= obstacles.length; tries++) {
    const hit = obstacles.find((o) => overlaps(at, o));
    if (!hit) return at;
    const gap = inset / 2;
    const moves: Box[] = [
      { ...at, y: hit.y - gap - at.h },
      { ...at, y: hit.y + hit.h + gap },
      { ...at, x: hit.x - gap - at.w },
      { ...at, x: hit.x + hit.w + gap },
    ].filter(fits);
    if (moves.length === 0) return at;
    const cost = (b: Box) => Math.abs(b.x - at.x) + Math.abs(b.y - at.y);
    moves.sort((a, b) => Number(clear(b)) - Number(clear(a)) || cost(a) - cost(b));
    at = moves[0]!;
  }
  return at;
}
