/**
 * Disk-space estimates, from docs/design.md, "Output size estimates". All sizes in bytes.
 * Every figure can be replaced with a measured one; the defaults are starting points.
 */

export interface SizeFigures {
  /** Bytes per pyramid pixel for compressed tiles. */
  tileBytesPerPixel: number;
  /** Bytes per output pixel for an exported frame. */
  frameBytesPerPixel: number;
  /** Bytes per frame in the finished HEIC. */
  heicBytesPerFrame: number;
}

/**
 * Starting figures, until real files give better ones.
 * - Tiles: 0.14, from sharp's DeepZoom JPEG tiles of the Orion 1913 × 2000 preview: 0.137 with
 *   256 px tiles, 0.133 with today's 512 px tiles. The full Orion source comes to 0.064 at 512 px
 *   (274 MB), so the figure errs high. Provisional until the tiling benchmark on the full sources.
 * - Frames: 1.6, the mean of three 5120 × 2880 PNG crops of the Orion source (0.94–1.90).
 * - HEIC: 12.9 MB per frame, measured: three 5120 × 2880 Orion crops built by wallpapper 1.9.0
 *   at its default quality (-q 1.0) came to 38,696,424 bytes. At -q 0.9 the same build was
 *   2.9 MB per frame.
 * See docs/research/wallpapper.md.
 */
export const DEFAULT_FIGURES: SizeFigures = {
  tileBytesPerPixel: 0.14,
  frameBytesPerPixel: 1.6,
  heicBytesPerFrame: 38_696_424 / 3,
};

/** A deep-zoom pyramid adds a third on top of the full-size level (1 + 1/4 + 1/16 + …). */
export const PYRAMID_FACTOR = 4 / 3;

/** Tile cache: source pixels × 4/3 × bytes per pixel. */
export function estimateTileCache(
  source: { width: number; height: number },
  figures: Pick<SizeFigures, 'tileBytesPerPixel'> = DEFAULT_FIGURES,
): number {
  return Math.round(source.width * source.height * PYRAMID_FACTOR * figures.tileBytesPerPixel);
}

/** The tile figure a real cache implies, to replace the default after the first build. */
export function measuredTileBytesPerPixel(
  source: { width: number; height: number },
  cacheBytes: number,
): number {
  return cacheBytes / (source.width * source.height * PYRAMID_FACTOR);
}

/**
 * Exported frames: output pixels × frame count × bytes per pixel. Once frames have been
 * written, pass their sizes: the estimate becomes what's written plus their average size for
 * each frame still to come.
 */
export function estimateExport(
  output: { width: number; height: number },
  frameCount: number,
  writtenBytes: readonly number[] = [],
  figures: Pick<SizeFigures, 'frameBytesPerPixel'> = DEFAULT_FIGURES,
): number {
  const remaining = Math.max(0, frameCount - writtenBytes.length);
  if (writtenBytes.length === 0) {
    return Math.round(output.width * output.height * frameCount * figures.frameBytesPerPixel);
  }
  const written = writtenBytes.reduce((a, b) => a + b, 0);
  return Math.round(written + (written / writtenBytes.length) * remaining);
}

/** Finished HEIC: frame count × average bytes per frame. */
export function estimateHeic(
  frameCount: number,
  figures: Pick<SizeFigures, 'heicBytesPerFrame'> = DEFAULT_FIGURES,
): number {
  return Math.round(frameCount * figures.heicBytesPerFrame);
}

/** The per-frame HEIC figure a real build implies. */
export function measuredHeicBytesPerFrame(heicBytes: number, frameCount: number): number {
  return heicBytes / frameCount;
}
