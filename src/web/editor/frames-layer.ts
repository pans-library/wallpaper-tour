/**
 * Frame outlines over the image and the minimap: one SVG layer each, redrawn whenever the view
 * moves or the frames change. Each frame has a number (its place in the tour) and a colour from
 * the fixed frame palette, so a frame looks the same on the image, the minimap and the
 * filmstrip. The layers never take pointer events; the viewer underneath gets them all.
 */
import type { Frame, Rect } from '../../shared/tour/types.ts';
import { OpenSeadragon, type Viewer } from './viewer.ts';

const NS = 'http://www.w3.org/2000/svg';

/** Corner handles on the selected frame, in screen pixels. */
const HANDLE_SIZE = 9;

/** How many colours the frame palette has (`--frame-1`…`--frame-8` in tokens.css). */
export const PALETTE_SIZE = 8;

/** The palette colour, 1 to 8, for the frame at `index` in the tour. */
export function paletteSlot(index: number): number {
  return (index % PALETTE_SIZE) + 1;
}

export interface LayerState {
  frames: readonly Frame[];
  selected: string | null;
  hovered: string | null;
  /** The frame being drawn, not yet in the tour. */
  draft: Rect | null;
  /** A frame being moved or resized, shown where it would go; the tour changes on release. */
  preview: { id: string; rect: Rect } | null;
}

type Toolkit = Pick<Viewer, 'viewport'>;

export class FramesLayer {
  readonly #viewer: Viewer;
  readonly #main: SVGSVGElement;
  readonly #mini: SVGSVGElement;
  readonly #drawn = new Set<() => void>();
  #state: LayerState = {
    frames: [],
    selected: null,
    hovered: null,
    draft: null,
    preview: null,
  };

  constructor(viewer: Viewer, stage: HTMLElement, minimap: HTMLElement) {
    this.#viewer = viewer;
    this.#main = layer(false);
    this.#mini = layer(true);
    stage.append(this.#main);
    minimap.append(this.#mini);
    viewer.addHandler('update-viewport', () => this.#drawMain());
    viewer.addHandler('open', () => this.render());
    viewer.navigator?.addHandler('update-viewport', () => this.#drawMini());
  }

  get state(): LayerState {
    return this.#state;
  }

  /** Called after each redraw over the image: the view moved or the frames changed. */
  onDraw(listener: () => void): () => void {
    this.#drawn.add(listener);
    return () => this.#drawn.delete(listener);
  }

  /** Where a frame is drawn: its rect, or where a move or resize in progress would put it. */
  rectOf(frame: Frame): Rect {
    const { preview } = this.#state;
    return preview?.id === frame.id ? preview.rect : frame.rect;
  }

  set(state: Partial<LayerState>): void {
    this.#state = { ...this.#state, ...state };
    this.render();
  }

  render(): void {
    this.#drawMain();
    this.#drawMini();
  }

  #drawMain() {
    const { frames, selected, hovered, draft } = this.#state;
    const nodes: SVGElement[] = frames.map((frame, i) =>
      outline(this.#viewer, this.rectOf(frame), paletteSlot(i), {
        id: frame.id,
        number: i + 1,
        selected: frame.id === selected,
        hovered: frame.id === hovered,
        // The selected frame's corners can be dragged to resize it.
        handles: frame.id === selected && !draft,
      }),
    );
    if (draft)
      nodes.push(outline(this.#viewer, draft, paletteSlot(frames.length), { draft: true }));
    this.#main.replaceChildren(...nodes);
    for (const listener of this.#drawn) listener();
  }

  #drawMini() {
    const navigator = this.#viewer.navigator;
    if (!navigator) return;
    const { frames, selected } = this.#state;
    this.#mini.replaceChildren(
      ...frames.map((frame, i) =>
        outline(navigator, this.rectOf(frame), paletteSlot(i), {
          id: frame.id,
          selected: frame.id === selected,
        }),
      ),
    );
  }
}

function layer(mini: boolean): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'frames-layer');
  svg.classList.toggle('frames-layer-mini', mini);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

interface OutlineOptions {
  id?: string;
  number?: number;
  selected?: boolean;
  hovered?: boolean;
  draft?: boolean;
  handles?: boolean;
}

/** One frame's outline, placed in `on`'s element coordinates, with its number at top left. */
function outline(on: Toolkit, rect: Rect, slot: number, options: OutlineOptions): SVGGElement {
  const a = on.viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(rect.x, rect.y));
  const b = on.viewport.imageToViewerElementCoordinates(
    new OpenSeadragon.Point(rect.x + rect.w, rect.y + rect.h),
  );
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'frame');
  g.classList.toggle('selected', options.selected === true);
  g.classList.toggle('hovered', options.hovered === true);
  g.classList.toggle('draft', options.draft === true);
  g.setAttribute('style', `--frame: var(--frame-${slot})`);
  if (options.id) g.setAttribute('data-id', options.id);

  const box = document.createElementNS(NS, 'rect');
  box.setAttribute('class', 'frame-box');
  box.setAttribute('x', String(a.x));
  box.setAttribute('y', String(a.y));
  box.setAttribute('width', String(Math.max(0, b.x - a.x)));
  box.setAttribute('height', String(Math.max(0, b.y - a.y)));
  g.append(box);

  if (options.number !== undefined) {
    const badge = document.createElementNS(NS, 'rect');
    badge.setAttribute('class', 'frame-badge');
    badge.setAttribute('x', String(a.x));
    badge.setAttribute('y', String(a.y));
    badge.setAttribute('width', String(options.number > 9 ? 26 : 20));
    badge.setAttribute('height', '20');
    const label = document.createElementNS(NS, 'text');
    label.setAttribute('class', 'frame-number');
    label.setAttribute('x', String(a.x + (options.number > 9 ? 13 : 10)));
    label.setAttribute('y', String(a.y + 14));
    label.textContent = String(options.number);
    g.append(badge, label);
  }
  if (options.handles) {
    for (const [x, y] of [
      [a.x, a.y],
      [b.x, a.y],
      [b.x, b.y],
      [a.x, b.y],
    ] as const) {
      const handle = document.createElementNS(NS, 'rect');
      handle.setAttribute('class', 'frame-handle');
      handle.setAttribute('x', String(x - HANDLE_SIZE / 2));
      handle.setAttribute('y', String(y - HANDLE_SIZE / 2));
      handle.setAttribute('width', String(HANDLE_SIZE));
      handle.setAttribute('height', String(HANDLE_SIZE));
      g.append(handle);
    }
  }
  return g;
}
