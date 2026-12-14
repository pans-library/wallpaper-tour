import { describe, expect, it } from 'vitest';
import { GAP, sheetLayout } from '../../scripts/contact-sheet.ts';

describe('contact sheet layout', () => {
  it('puts two tiles per row with a gap', () => {
    const { width, height, positions } = sheetLayout(3, 640, 360);
    expect(width).toBe(1280 + GAP);
    expect(height).toBe(720 + GAP);
    expect(positions).toEqual([
      { left: 0, top: 0 },
      { left: 640 + GAP, top: 0 },
      { left: 0, top: 360 + GAP },
    ]);
  });

  it('is one tile wide for a single frame', () => {
    expect(sheetLayout(1, 640, 360)).toMatchObject({ width: 640, height: 360 });
  });
});
