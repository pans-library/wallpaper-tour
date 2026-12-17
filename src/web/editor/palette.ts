/**
 * The frame palette: frame N takes colour ((N - 1) mod 8) + 1 (`--frame-1`…`--frame-8` in
 * tokens.css), the same on the image, the minimap, the filmstrip and the review cards. No
 * OpenSeadragon import, so the review page can use it without loading the viewer.
 */

/** How many colours the frame palette has. */
export const PALETTE_SIZE = 8;

/** The palette colour, 1 to 8, for the frame at `index` in the tour. */
export function paletteSlot(index: number): number {
  return (index % PALETTE_SIZE) + 1;
}
