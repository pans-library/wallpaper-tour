/**
 * Frame thumbnails drawn from the tile cache, at the coarsest level with enough pixels, so they
 * never read the source image itself. The editor's filmstrip takes its tile grid from the open
 * viewer; the review page, which doesn't load OpenSeadragon, reads the cache's `.dzi` itself.
 * Either way the tiles come from the same URLs, so the browser's cache usually has them.
 */
import { parseDzi, type TileGrid } from '../shared/tiles/dzi.ts';
import { levelFor, placeTile, tilesCovering } from '../shared/tiles/region.ts';
import type { Rect } from '../shared/tour/types.ts';

export type { TileGrid };

/** Fetches and reads a cache's `.dzi`; null if it can't be read. */
export async function loadDzi(url: string, signal?: AbortSignal): Promise<TileGrid | null> {
  const res = await fetch(url, signal ? { signal } : {});
  if (!res.ok) return null;
  return parseDzi(await res.text(), url);
}

const SMOOTH: ImageSmoothingQuality = 'high';

/** How far the copy under each tile reaches past it, in canvas pixels. */
const UNDERLAP = 2;

/** Draws frame thumbnails from one tile grid, sharing tile images between them. */
export class Thumbnails {
  readonly #grid: TileGrid;
  readonly #signal: AbortSignal;
  readonly #images = new Map<string, Promise<HTMLImageElement>>();

  constructor(grid: TileGrid, signal: AbortSignal) {
    this.#grid = grid;
    this.#signal = signal;
  }

  /**
   * Draws the frame's part of the image into `canvas`, `width` × `height` CSS pixels. The
   * canvas's `data-drawn` names the rect once it's drawn; a newer draw into the same canvas
   * wins over one still loading tiles.
   */
  async draw(canvas: HTMLCanvasElement, rect: Rect, width: number, height: number): Promise<void> {
    const grid = this.#grid;
    const key = `${rect.x},${rect.y},${rect.w},${width}`;
    canvas.dataset.key = key;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(width * dpr);
    const hgt = Math.round(height * dpr);
    const level = levelFor(rect.w, w, grid.maxLevel);
    const pieces = tilesCovering(rect, level, grid);
    const loaded = await Promise.all(
      pieces.map((p) => this.#image(grid.tileUrl(p.level, p.col, p.row)).catch(() => null)),
    );
    if (this.#signal.aborted || canvas.dataset.key !== key) return;
    canvas.width = w;
    canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = SMOOTH;
    // Some browsers soften the edges of a scaled image even on whole pixels, which would let the
    // background show between tiles. So every tile is drawn twice: first a slightly larger copy
    // that reaches under its neighbours, then all of them again in their exact places.
    for (const grow of [UNDERLAP, 0]) {
      pieces.forEach((p, i) => {
        const img = loaded[i];
        if (!img) return;
        const tile = { width: img.naturalWidth, height: img.naturalHeight };
        const at = placeTile(p, tile, rect, w, hgt, grid);
        ctx.drawImage(
          img,
          at.sx,
          at.sy,
          at.sw,
          at.sh,
          at.dx - grow,
          at.dy - grow,
          at.dw + 2 * grow,
          at.dh + 2 * grow,
        );
      });
    }
    canvas.dataset.drawn = key;
  }

  #image(url: string): Promise<HTMLImageElement> {
    let loading = this.#images.get(url);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => {
          this.#images.delete(url);
          reject(new Error(url));
        };
        img.src = url;
      });
      this.#images.set(url, loading);
    }
    return loading;
  }
}
