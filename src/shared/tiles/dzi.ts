/**
 * Deep Zoom `.dzi` descriptions, read without a DOM so the review page (which doesn't load
 * OpenSeadragon) and the unit tests can both use it.
 */
import type { Pyramid } from './region.ts';

/** A tile pyramid and where its tiles are. */
export interface TileGrid extends Pyramid {
  tileUrl(level: number, col: number, row: number): string;
}

/**
 * Reads a Deep Zoom `.dzi` description: tile size, overlap, format and full size. The levels
 * run from 1 × 1 (level 0) to the full size, halving each time, as OpenSeadragon counts them.
 * Returns null when the text isn't one.
 */
export function parseDzi(xml: string, dziUrl: string): TileGrid | null {
  const attr = (tag: string, name: string) => {
    const element = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>`).exec(xml)?.[0];
    const value = element && new RegExp(`\\b${name}="([^"]*)"`).exec(element)?.[1];
    return value ?? null;
  };
  const tileSize = Number(attr('Image', 'TileSize'));
  const overlap = Number(attr('Image', 'Overlap') ?? 0);
  const format = attr('Image', 'Format');
  const width = Number(attr('Size', 'Width'));
  const height = Number(attr('Size', 'Height'));
  if (!format || ![tileSize, overlap, width, height].every((n) => Number.isInteger(n) && n >= 0))
    return null;
  if (tileSize === 0 || width === 0 || height === 0) return null;
  const maxLevel = Math.ceil(Math.log2(Math.max(width, height)));
  const base = dziUrl.replace(/\.dzi$/, '_files');
  return {
    width,
    height,
    tileSize,
    overlap,
    maxLevel,
    tileUrl: (level, col, row) => `${base}/${level}/${col}_${row}.${format}`,
  };
}
