import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIGURES,
  estimateExport,
  estimateHeic,
  estimateTileCache,
  measuredHeicBytesPerFrame,
  measuredTileBytesPerPixel,
} from '../../src/shared/estimates.ts';

const orion = { width: 55320, height: 57844 };
const fiveK = { width: 5120, height: 2880 };

describe('tile cache estimate', () => {
  it('is source pixels × 4/3 × bytes per pixel', () => {
    expect(estimateTileCache({ width: 3000, height: 1000 }, { tileBytesPerPixel: 0.5 })).toBe(
      2_000_000,
    );
  });

  it('gives a plausible figure for the Orion source with the defaults', () => {
    // 3.2 gigapixels → about 0.6 GB of tiles.
    expect(estimateTileCache(orion) / 1e9).toBeCloseTo(0.6, 1);
  });

  it('can be replaced by the figure a real cache implies', () => {
    const tileBytesPerPixel = measuredTileBytesPerPixel(orion, 900_000_000);
    expect(estimateTileCache(orion, { tileBytesPerPixel })).toBe(900_000_000);
  });
});

describe('export estimate', () => {
  it('is output pixels × frames × bytes per pixel before anything is written', () => {
    expect(estimateExport(fiveK, 10, [], { frameBytesPerPixel: 2 })).toBe(5120 * 2880 * 10 * 2);
    expect(estimateExport(fiveK, 24)).toBe(Math.round(5120 * 2880 * 24 * 1.6));
  });

  it('uses the real size of written frames for the rest', () => {
    expect(estimateExport(fiveK, 4, [10_000_000])).toBe(40_000_000);
    expect(estimateExport(fiveK, 4, [10_000_000, 20_000_000])).toBe(60_000_000);
  });

  it('is exactly what was written once every frame is', () => {
    expect(estimateExport(fiveK, 2, [10, 20])).toBe(30);
  });

  it('is zero for no frames', () => {
    expect(estimateExport(fiveK, 0)).toBe(0);
  });
});

describe('HEIC estimate', () => {
  it('starts from the measured Orion build: 3 frames at 5K, 38,696,424 bytes', () => {
    expect(estimateHeic(3)).toBe(38_696_424);
    expect(DEFAULT_FIGURES.heicBytesPerFrame / 1e6).toBeCloseTo(12.9, 1);
  });

  it('can be replaced by a real build', () => {
    // The Mojave reference: 16 frames, 114 MB.
    const heicBytesPerFrame = measuredHeicBytesPerFrame(114_000_000, 16);
    expect(estimateHeic(16, { heicBytesPerFrame })).toBe(114_000_000);
  });
});
