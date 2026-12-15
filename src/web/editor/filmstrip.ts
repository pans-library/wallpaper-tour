/**
 * The filmstrip along the bottom: each frame as a thumbnail, in tour order, with its number and
 * palette colour. Click a thumbnail to select its frame and zoom to fit it; drag thumbnails, or
 * press Alt with an arrow key, to reorder. New frames appear at the end. "Review frames" sits
 * at the strip's end.
 *
 * Thumbnails are drawn from the tile cache, at the coarsest level with enough pixels, so they
 * never read the source image itself. Tiles come from the same URLs as the viewer's, so the
 * browser's cache usually has them already.
 */
import { levelFor, tilesCovering, type Pyramid } from '../../shared/tiles/region.ts';
import type { Frame, Rect } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import { toHash } from '../routes.ts';
import type { FrameTool } from './frame-tool.ts';
import { paletteSlot } from './frames-layer.ts';
import type { TourSession } from './session.ts';
import { fitFrame, type Viewer } from './viewer.ts';

/** Thumbnail height in CSS pixels; the width follows the output's aspect ratio. */
export const THUMB_HEIGHT = 40;

const SMOOTH: ImageSmoothingQuality = 'high';
const MIME = 'text/plain';
const MOVE: DataTransfer['effectAllowed'] = 'move';

interface Thumb {
  item: HTMLLIElement;
  button: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  number: HTMLSpanElement;
  /** What was last drawn: the rect and size, so an unchanged frame isn't drawn again. */
  drawn: string;
}

export function filmstrip(
  i18n: I18n,
  slug: string,
  viewer: Viewer,
  session: TourSession,
  tool: FrameTool,
  signal: AbortSignal,
): HTMLElement {
  const list = h.ol({ class: 'filmstrip-frames', 'aria-label': i18n.t('editor.filmstrip.frames') });
  const empty = h.p({ class: 'filmstrip-empty' }, i18n.t('editor.filmstrip.empty'));
  const strip = h.section(
    { class: 'island filmstrip', 'aria-label': i18n.t('editor.filmstrip.label') },
    empty,
    list,
    h.span({ class: 'filmstrip-rule', 'aria-hidden': 'true' }),
    h.a(
      { class: 'button filmstrip-review', href: toHash({ screen: 'review', slug }) },
      i18n.t('editor.filmstrip.review'),
    ),
  );

  const thumbs = new Map<string, Thumb>();
  const images = new Map<string, Promise<HTMLImageElement>>();
  let dragged: string | null = null;

  const titleOf = (frame: Frame, n: number) =>
    frame.label
      ? i18n.t('editor.filmstrip.namedFrame', { number: n, name: frame.label })
      : i18n.t('editor.frame.number', { number: n });

  function thumbFor(id: string): Thumb {
    const existing = thumbs.get(id);
    if (existing) return existing;
    const canvas = h.canvas({ class: 'thumb-image', 'aria-hidden': 'true' });
    const number = h.span({ class: 'thumb-number', 'aria-hidden': 'true' });
    const button = h.button(
      {
        class: 'thumb',
        type: 'button',
        'data-id': id,
        title: i18n.t('editor.filmstrip.hint'),
        on: {
          click: () => {
            const frame = session.tour.frames.find((f) => f.id === id);
            if (!frame) return;
            tool.select(id);
            fitFrame(viewer, frame.rect);
          },
          keydown: (e: KeyboardEvent) => {
            if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            e.stopPropagation();
            const frames = session.tour.frames;
            const from = frames.findIndex((f) => f.id === id);
            const to = from + (e.key === 'ArrowLeft' ? -1 : 1);
            if (to < 0 || to >= frames.length) return;
            move(id, to);
            button.focus();
          },
          dragstart: (e: DragEvent) => {
            dragged = id;
            e.dataTransfer?.setData(MIME, id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = MOVE;
            item.classList.add('dragging');
          },
          dragend: () => {
            dragged = null;
            item.classList.remove('dragging');
            clearMarks();
          },
        },
      },
      canvas,
      number,
    );
    button.draggable = true;
    const item = h.li({ class: 'filmstrip-frame' }, button);
    item.addEventListener('dragover', (e) => {
      if (!dragged || dragged === id) return;
      e.preventDefault();
      clearMarks();
      item.classList.add(after(item, e) ? 'drop-after' : 'drop-before');
    });
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      const moving = dragged ?? e.dataTransfer?.getData(MIME);
      clearMarks();
      if (!moving || moving === id) return;
      const frames = session.tour.frames.filter((f) => f.id !== moving);
      const at = frames.findIndex((f) => f.id === id);
      move(moving, at + (after(item, e) ? 1 : 0));
    });
    const thumb: Thumb = { item, button, canvas, number, drawn: '' };
    thumbs.set(id, thumb);
    return thumb;
  }

  /** Moves frame `id` to position `to` in the tour (counted without it). */
  function move(id: string, to: number) {
    session.change((tour) => {
      const frame = tour.frames.find((f) => f.id === id);
      if (!frame) return tour;
      const rest = tour.frames.filter((f) => f.id !== id);
      rest.splice(to, 0, frame);
      return { ...tour, frames: rest };
    });
  }

  function clearMarks() {
    for (const { item } of thumbs.values()) item.classList.remove('drop-before', 'drop-after');
  }

  function render() {
    const { frames, output } = session.tour;
    empty.hidden = frames.length > 0;
    list.hidden = frames.length === 0;
    for (const id of thumbs.keys()) {
      if (!frames.some((f) => f.id === id)) thumbs.delete(id);
    }
    const width = Math.round((THUMB_HEIGHT * output.width) / output.height);
    list.replaceChildren(
      ...frames.map((frame, i) => {
        const thumb = thumbFor(frame.id);
        const title = titleOf(frame, i + 1);
        thumb.button.setAttribute('aria-label', title);
        thumb.button.setAttribute('aria-current', String(frame.id === tool.selected));
        thumb.item.setAttribute('style', `--frame: var(--frame-${paletteSlot(i)})`);
        thumb.number.textContent = String(i + 1);
        thumb.canvas.style.width = `${width}px`;
        thumb.canvas.style.height = `${THUMB_HEIGHT}px`;
        const key = `${frame.rect.x},${frame.rect.y},${frame.rect.w},${width}`;
        // Until the image has opened there's no tile source to draw from.
        if (thumb.drawn !== key && viewer.world.getItemAt(0)) {
          thumb.drawn = key;
          void draw(thumb.canvas, frame.rect, width);
        }
        return thumb.item;
      }),
    );
    showSelected();
  }

  /** Scrolls the strip so the selected thumbnail is in view. */
  function showSelected() {
    const thumb = tool.selected ? thumbs.get(tool.selected) : undefined;
    for (const [id, t] of thumbs)
      t.button.setAttribute('aria-current', String(id === tool.selected));
    if (!thumb) return;
    const left = thumb.item.offsetLeft;
    const right = left + thumb.item.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }

  /** Draws the frame's part of the image from the tile cache. */
  async function draw(canvas: HTMLCanvasElement, rect: Rect, width: number) {
    const source = viewer.world.getItemAt(0)?.source;
    if (!source) return;
    const key = `${rect.x},${rect.y},${rect.w},${width}`;
    canvas.dataset.key = key;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(width * dpr);
    const hgt = Math.round(THUMB_HEIGHT * dpr);
    const pyramid: Pyramid = {
      width: source.dimensions.x,
      height: source.dimensions.y,
      maxLevel: source.maxLevel,
      tileSize: source.getTileWidth(source.maxLevel),
      overlap: source.tileOverlap,
    };
    const level = levelFor(rect.w, w, pyramid.maxLevel);
    const pieces = tilesCovering(rect, level, pyramid);
    const loaded = await Promise.all(
      pieces.map((p) => image(String(source.getTileUrl(p.level, p.col, p.row))).catch(() => null)),
    );
    // A newer draw for this canvas started while the tiles loaded.
    if (signal.aborted || canvas.dataset.key !== key) return;
    canvas.width = w;
    canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = SMOOTH;
    const k = w / rect.w;
    pieces.forEach((p, i) => {
      const img = loaded[i];
      if (!img) return;
      ctx.drawImage(
        img,
        (p.x - rect.x) * k,
        (p.y - rect.y) * k,
        img.naturalWidth * p.step * k,
        img.naturalHeight * p.step * k,
      );
    });
    canvas.dataset.drawn = key;
  }

  function image(url: string): Promise<HTMLImageElement> {
    let loading = images.get(url);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => {
          images.delete(url);
          reject(new Error(url));
        };
        img.src = url;
      });
      images.set(url, loading);
    }
    return loading;
  }

  session.on('change', render);
  tool.onChange(showSelected);
  // Thumbnails need the image's tile source.
  viewer.addHandler('open', render);
  render();
  return strip;
}

/** Whether a drop at the pointer goes after `item` rather than before it. */
function after(item: HTMLElement, e: DragEvent): boolean {
  const box = item.getBoundingClientRect();
  return e.clientX > box.left + box.width / 2;
}
