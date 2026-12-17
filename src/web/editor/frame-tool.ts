/**
 * The editor's tools and frame selection.
 *
 * - Pan: dragging moves around the image (the viewer's own behaviour).
 * - Add Frame: dragging draws a new frame, its aspect ratio locked to the output size. Shift
 *   draws from the centre.
 *
 * With either tool:
 * - a click on a frame selects it, and a click elsewhere clears the selection;
 * - dragging the selected frame moves it, and dragging one of its corners resizes it, the
 *   aspect ratio still locked: the opposite corner stays put, or with Shift the centre does;
 * - hovering a frame shows a pointer (or a move or resize cursor on the selected one), except
 *   mid-drag: a pan or a new frame can cross a frame.
 *
 * With edge panning on, holding the pointer near an edge while drawing, moving or resizing
 * scrolls the view, so a frame can reach past the screen. A move or resize is shown as it goes
 * and saved once, when the drag ends.
 */
import {
  centreOf,
  corners,
  frameAt,
  moveRect,
  nextFrameId,
  rectFromDrag,
  type Point,
} from '../../shared/tour/frames.ts';
import type { Frame, Rect } from '../../shared/tour/types.ts';
import { EDGE_SPEED, edgePush } from './edge-pan.ts';
import type { FramesLayer } from './frames-layer.ts';
import type { TourSession } from './session.ts';
import { OpenSeadragon, type Viewer } from './viewer.ts';

export type Tool = 'pan' | 'add';

export const PAN: Tool = 'pan';
export const ADD_FRAME: Tool = 'add';

/** A drag shorter than this, in screen pixels, is a click and changes nothing. */
const MIN_DRAG_PX = 5;

/** How close, in screen pixels, the pointer must be to a corner of the selected frame to grab it. */
export const HANDLE_REACH_PX = 10;

/** What a drag is doing. Points are in source pixels, so they stay put while the view scrolls. */
type Gesture =
  | { kind: 'draw'; start: Point }
  | { kind: 'move'; id: string; from: Rect; start: Point }
  | { kind: 'resize'; id: string; from: Rect; corner: number };

interface Drag {
  gesture: Gesture;
  /** Where the press was, and where the pointer is now, in the viewer's element pixels. */
  pressedAt: Point;
  pointer: Point;
  shift: boolean;
  /** The rect the drag would give if it ended now; null until it passes MIN_DRAG_PX. */
  rect: Rect | null;
}

/** What's under the pointer, for its cursor. */
type Zone =
  { kind: 'none' } | { kind: 'frame' | 'body'; id: string } | { kind: 'corner'; i: number };

const NONE: Zone = { kind: 'none' };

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
  #drag: Drag | null = null;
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
      const at = { x: e.position.x, y: e.position.y };
      const gesture = this.#gestureAt(at);
      this.#setZone(NONE);
      if (!gesture) return;
      this.#drag = {
        gesture,
        pressedAt: at,
        pointer: at,
        shift: shiftKey(e.originalEvent),
        rect: null,
      };
    });
    viewer.addHandler('canvas-drag', (e) => {
      const drag = this.#drag;
      if (!drag) return;
      e.preventDefaultAction = true;
      drag.pointer = { x: e.position.x, y: e.position.y };
      drag.shift = shiftKey(e.originalEvent);
      if (drag.rect || distance(drag.pressedAt, drag.pointer) >= MIN_DRAG_PX) {
        this.#update(drag);
        this.#startEdgePan();
      }
    });
    // No fling after a frame drag.
    viewer.addHandler('canvas-drag-end', (e) => {
      if (this.#drag) e.preventDefaultAction = true;
    });
    viewer.addHandler('canvas-release', () => {
      this.#dragging = false;
      const drag = this.#drag;
      this.#drag = null;
      this.#stopEdgePan();
      if (drag) this.#finish(drag);
    });
    viewer.addHandler('canvas-click', (e) => {
      if (!e.quick) return;
      const hit = frameAt(this.#session.tour.frames, this.#toImage(e.position));
      this.select(hit?.id ?? null);
    });

    stage.addEventListener('pointermove', (e) => {
      if (this.#dragging || e.buttons !== 0) return;
      const box = this.#viewer.element.getBoundingClientRect();
      this.#setZone(this.#zoneAt({ x: e.clientX - box.left, y: e.clientY - box.top }));
    });
    stage.addEventListener('pointerleave', () => this.#setZone(NONE));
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

  /** Moves the selected frame by whole source pixels, stopping at the image's edges. */
  nudge(dx: number, dy: number): void {
    const frame = this.#selectedFrame();
    if (!frame || this.#drag) return;
    const rect = moveRect(frame.rect, dx, dy, this.#session.tour.source);
    if (sameRect(rect, frame.rect)) return;
    this.#edit(frame.id, (f) => ({ ...f, rect }));
  }

  /** Names a frame; an empty name goes back to its number. */
  rename(id: string, name: string): void {
    const label = name.trim();
    this.#edit(id, (f) => {
      const named: Frame = { ...f, label };
      if (!label) delete named.label;
      return named;
    });
  }

  /** Removes the selected frame; the selection clears. */
  removeSelected(): void {
    const id = this.#selected;
    if (!id || this.#drag) return;
    this.#session.change((tour) => ({ ...tour, frames: tour.frames.filter((f) => f.id !== id) }));
  }

  /** Drops a drag in progress, leaving the frames as they were. */
  cancel(): boolean {
    if (!this.#drag) return false;
    this.#drag = null;
    this.#stopEdgePan();
    this.#layer.set({ draft: null, preview: null });
    return true;
  }

  destroy(): void {
    this.#stopEdgePan();
    this.#listeners.clear();
  }

  /** What a press at `at` (element pixels) starts, if not a pan. */
  #gestureAt(at: Point): Gesture | null {
    const zone = this.#zoneAt(at);
    const frame = this.#selectedFrame();
    if (zone.kind === 'corner' && frame) {
      return { kind: 'resize', id: frame.id, from: frame.rect, corner: zone.i };
    }
    if (zone.kind === 'body' && frame) {
      return { kind: 'move', id: frame.id, from: frame.rect, start: this.#toImage(at) };
    }
    if (this.#tool === ADD_FRAME) return { kind: 'draw', start: this.#toImage(at) };
    return null;
  }

  /**
   * What's under `at`: a corner of the selected frame, then the selected frame's body (it can
   * be grabbed even where another frame lies on top), then any frame.
   */
  #zoneAt(at: Point): Zone {
    const frame = this.#selectedFrame();
    if (frame) {
      const i = corners(frame.rect).findIndex(
        (c) => distance(this.#toElement(c), at) <= HANDLE_REACH_PX,
      );
      if (i !== -1) return { kind: 'corner', i };
    }
    const point = this.#toImage(at);
    if (frame && frameAt([frame], point)) return { kind: 'body', id: frame.id };
    const hit = frameAt(this.#session.tour.frames, point);
    return hit ? { kind: 'frame', id: hit.id } : NONE;
  }

  #update(drag: Drag) {
    const { output, source } = this.#session.tour;
    const pointer = this.#toImage(drag.pointer);
    const g = drag.gesture;
    if (g.kind === 'draw') {
      drag.rect = rectFromDrag(g.start, pointer, output, source, { fromCentre: drag.shift });
      this.#layer.set({ draft: drag.rect });
      return;
    }
    if (g.kind === 'move') {
      drag.rect = moveRect(g.from, pointer.x - g.start.x, pointer.y - g.start.y, source);
    } else {
      const anchor = drag.shift ? centreOf(g.from) : corners(g.from)[(g.corner + 2) % 4]!;
      drag.rect = rectFromDrag(anchor, pointer, output, source, { fromCentre: drag.shift });
    }
    this.#layer.set({ preview: { id: g.id, rect: drag.rect } });
  }

  #finish(drag: Drag) {
    const g = drag.gesture;
    const rect = drag.rect;
    if (g.kind === 'draw') {
      this.#layer.set({ draft: null });
      if (rect) this.#add(rect);
      return;
    }
    this.#layer.set({ preview: null });
    if (rect && !sameRect(rect, g.from)) this.#edit(g.id, (f) => ({ ...f, rect }));
  }

  #edit(id: string, change: (frame: Frame) => Frame) {
    this.#session.change((tour) => ({
      ...tour,
      frames: tour.frames.map((f) => (f.id === id ? change(f) : f)),
    }));
  }

  #add(rect: Rect) {
    let id = '';
    this.#session.change((tour) => {
      id = nextFrameId(tour.frames);
      return { ...tour, frames: [...tour.frames, { id, rect }] };
    });
    this.select(id);
  }

  #selectedFrame(): Frame | undefined {
    return this.#selected
      ? this.#session.tour.frames.find((f) => f.id === this.#selected)
      : undefined;
  }

  /** While a frame is dragged, scrolls the view when the pointer is held near an edge. */
  #startEdgePan() {
    if (this.#frame) return;
    let last = performance.now();
    const tick = (now: number) => {
      const drag = this.#drag;
      if (!drag) {
        this.#frame = 0;
        return;
      }
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (this.#edgePan) {
        const el = this.#viewer.element;
        const push = edgePush(drag.pointer.x, drag.pointer.y, el.clientWidth, el.clientHeight);
        if (push.x !== 0 || push.y !== 0) {
          const step = new OpenSeadragon.Point(
            push.x * EDGE_SPEED * seconds,
            push.y * EDGE_SPEED * seconds,
          );
          const viewport = this.#viewer.viewport;
          viewport.panBy(viewport.deltaPointsFromPixels(step, true), true);
          viewport.applyConstraints(true);
          this.#update(drag);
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

  #setZone(zone: Zone) {
    const id = zone.kind === 'frame' || zone.kind === 'body' ? zone.id : null;
    const corner = zone.kind === 'corner' ? zone.i : -1;
    const stage = this.#stage;
    stage.classList.toggle('over-frame', zone.kind === 'frame');
    stage.classList.toggle('over-selected', zone.kind === 'body');
    // Top left and bottom right resize along one diagonal, the other two along the other.
    stage.classList.toggle('over-corner-nwse', corner === 0 || corner === 2);
    stage.classList.toggle('over-corner-nesw', corner === 1 || corner === 3);
    if (id !== this.#hovered) {
      this.#hovered = id;
      this.#layer.set({ hovered: id });
    }
  }

  #applyToolClass() {
    this.#stage.classList.toggle('tool-add', this.#tool === ADD_FRAME);
  }

  #toImage(at: Point): Point {
    const p = this.#viewer.viewport.viewerElementToImageCoordinates(
      new OpenSeadragon.Point(at.x, at.y),
    );
    return { x: p.x, y: p.y };
  }

  #toElement(at: Point): Point {
    const p = this.#viewer.viewport.imageToViewerElementCoordinates(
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

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}
