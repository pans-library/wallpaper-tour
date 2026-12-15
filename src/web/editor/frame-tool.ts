/**
 * The editor's tools and frame selection.
 *
 * - Pan: dragging moves around the image (the viewer's own behaviour).
 * - Add Frame: dragging draws a new frame, its aspect ratio locked to the output size. Shift
 *   draws from the centre. With edge panning on, holding the pointer near an edge scrolls the
 *   view so the frame can grow past the screen.
 *
 * With either tool, a click on a frame selects it and a click elsewhere clears the selection.
 * Hovering a frame shows a pointer, except mid-drag: a pan or a new frame can cross a frame.
 */
import { frameAt, nextFrameId, rectFromDrag, type Point } from '../../shared/tour/frames.ts';
import type { Rect } from '../../shared/tour/types.ts';
import { EDGE_SPEED, edgePush } from './edge-pan.ts';
import type { FramesLayer } from './frames-layer.ts';
import type { TourSession } from './session.ts';
import { OpenSeadragon, type Viewer } from './viewer.ts';

export type Tool = 'pan' | 'add';

export const PAN: Tool = 'pan';
export const ADD_FRAME: Tool = 'add';

/** A drag shorter than this, in screen pixels, is a click and draws nothing. */
const MIN_DRAG_PX = 5;

interface Draft {
  /** Where the drag started, in source pixels: it stays put while the view scrolls. */
  start: Point;
  /** Where the press was, and where the pointer is now, in the viewer's element pixels. */
  pressedAt: Point;
  pointer: Point;
  fromCentre: boolean;
  rect: Rect | null;
}

export class FrameTool {
  readonly #viewer: Viewer;
  readonly #session: TourSession;
  readonly #layer: FramesLayer;
  readonly #stage: HTMLElement;
  readonly #listeners = new Set<() => void>();
  #tool: Tool = PAN;
  #edgePan = true;
  #selected: string | null = null;
  #hovered: string | null = null;
  #dragging = false;
  #draft: Draft | null = null;
  #frame = 0;

  constructor(viewer: Viewer, session: TourSession, layer: FramesLayer, stage: HTMLElement) {
    this.#viewer = viewer;
    this.#session = session;
    this.#layer = layer;
    this.#stage = stage;

    layer.set({ frames: session.tour.frames });
    session.on('change', (tour) => {
      if (this.#selected && !tour.frames.some((f) => f.id === this.#selected)) {
        this.#selected = null;
        this.#notify();
      }
      layer.set({ frames: tour.frames, selected: this.#selected });
    });

    viewer.addHandler('canvas-press', (e) => {
      this.#dragging = true;
      this.#setHovered(null);
      if (this.#tool !== 'add') return;
      const at = { x: e.position.x, y: e.position.y };
      this.#draft = {
        start: this.#toImage(at),
        pressedAt: at,
        pointer: at,
        fromCentre: shiftKey(e.originalEvent),
        rect: null,
      };
    });
    viewer.addHandler('canvas-drag', (e) => {
      const draft = this.#draft;
      if (!draft) return;
      e.preventDefaultAction = true;
      draft.pointer = { x: e.position.x, y: e.position.y };
      draft.fromCentre = shiftKey(e.originalEvent);
      if (distance(draft.pressedAt, draft.pointer) >= MIN_DRAG_PX || draft.rect) {
        this.#redraw(draft);
        this.#startEdgePan();
      }
    });
    // No fling after drawing.
    viewer.addHandler('canvas-drag-end', (e) => {
      if (this.#draft) e.preventDefaultAction = true;
    });
    viewer.addHandler('canvas-release', () => {
      this.#dragging = false;
      const draft = this.#draft;
      this.#draft = null;
      this.#stopEdgePan();
      if (draft?.rect) this.#add(draft.rect);
      else if (draft) this.#layer.set({ draft: null });
    });
    viewer.addHandler('canvas-click', (e) => {
      if (!e.quick) return;
      const hit = frameAt(this.#session.tour.frames, this.#toImage(e.position));
      this.select(hit?.id ?? null);
    });

    stage.addEventListener('pointermove', (e) => {
      if (this.#dragging || e.buttons !== 0) return;
      const box = this.#viewer.element.getBoundingClientRect();
      const at = { x: e.clientX - box.left, y: e.clientY - box.top };
      this.#setHovered(frameAt(this.#session.tour.frames, this.#toImage(at))?.id ?? null);
    });
    stage.addEventListener('pointerleave', () => this.#setHovered(null));
    this.#applyToolClass();
  }

  get tool(): Tool {
    return this.#tool;
  }

  get edgePan(): boolean {
    return this.#edgePan;
  }

  get selected(): string | null {
    return this.#selected;
  }

  get hovered(): string | null {
    return this.#hovered;
  }

  /** Called when the tool, edge panning or the selection changes. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  setTool(tool: Tool): void {
    if (tool === this.#tool) return;
    this.#tool = tool;
    this.#applyToolClass();
    this.#notify();
  }

  setEdgePan(on: boolean): void {
    if (on === this.#edgePan) return;
    this.#edgePan = on;
    this.#notify();
  }

  select(id: string | null): void {
    if (id === this.#selected) return;
    this.#selected = id;
    this.#layer.set({ selected: id });
    this.#notify();
  }

  /** Selects the next (1) or previous (-1) frame in tour order, wrapping round. */
  step(by: 1 | -1): void {
    const frames = this.#session.tour.frames;
    if (frames.length === 0) return;
    const at = frames.findIndex((f) => f.id === this.#selected);
    const next = at === -1 ? (by === 1 ? 0 : frames.length - 1) : at + by;
    this.select(frames[(next + frames.length) % frames.length]!.id);
  }

  /** Drops a frame being drawn, if any. */
  cancel(): boolean {
    if (!this.#draft) return false;
    this.#draft = null;
    this.#stopEdgePan();
    this.#layer.set({ draft: null });
    return true;
  }

  destroy(): void {
    this.#stopEdgePan();
    this.#listeners.clear();
  }

  #add(rect: Rect) {
    let id = '';
    this.#session.change((tour) => {
      id = nextFrameId(tour.frames);
      return { ...tour, frames: [...tour.frames, { id, rect }] };
    });
    this.#layer.set({ draft: null });
    this.select(id);
  }

  #redraw(draft: Draft) {
    const { output, source } = this.#session.tour;
    draft.rect = rectFromDrag(draft.start, this.#toImage(draft.pointer), output, source, {
      fromCentre: draft.fromCentre,
    });
    this.#layer.set({ draft: draft.rect });
  }

  /** While a frame is drawn, scrolls the view when the pointer is held near an edge. */
  #startEdgePan() {
    if (this.#frame) return;
    let last = performance.now();
    const tick = (now: number) => {
      const draft = this.#draft;
      if (!draft) {
        this.#frame = 0;
        return;
      }
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (this.#edgePan) {
        const el = this.#viewer.element;
        const push = edgePush(draft.pointer.x, draft.pointer.y, el.clientWidth, el.clientHeight);
        if (push.x !== 0 || push.y !== 0) {
          const step = new OpenSeadragon.Point(
            push.x * EDGE_SPEED * seconds,
            push.y * EDGE_SPEED * seconds,
          );
          const viewport = this.#viewer.viewport;
          viewport.panBy(viewport.deltaPointsFromPixels(step, true), true);
          viewport.applyConstraints(true);
          this.#redraw(draft);
        }
      }
      this.#frame = requestAnimationFrame(tick);
    };
    this.#frame = requestAnimationFrame(tick);
  }

  #stopEdgePan() {
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  #setHovered(id: string | null) {
    if (id === this.#hovered) return;
    this.#hovered = id;
    this.#stage.classList.toggle('over-frame', id !== null);
    this.#layer.set({ hovered: id });
  }

  #applyToolClass() {
    this.#stage.classList.toggle('tool-add', this.#tool === 'add');
  }

  #toImage(at: Point): Point {
    const p = this.#viewer.viewport.viewerElementToImageCoordinates(
      new OpenSeadragon.Point(at.x, at.y),
    );
    return { x: p.x, y: p.y };
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }
}

function shiftKey(event: Event | undefined): boolean {
  return event instanceof MouseEvent && event.shiftKey;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
