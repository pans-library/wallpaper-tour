/**
 * The editor's state in localStorage, per tour, so a page refresh never loses work: the
 * selected frame, where the view is, and edits not yet saved to tour.json (a save waiting,
 * running or failed). Saved edits are dropped from it, since tour.json has them.
 *
 * Unsaved edits are restored on top of the version they were made from. If tour.json changed
 * since (another tab, or a hand edit), the first save is refused and the usual conflict choice
 * appears, so nothing is overwritten silently.
 */
import type { Tour } from '../../shared/tour/types.ts';
import type { LoadedTour } from '../api.ts';
import type { TourSession } from './session.ts';

const PREFIX = 'wallpaper-tour:editor:';

export interface Recovery {
  /** The tour.json version the unsaved edits were made from. */
  version?: string;
  /** Edits not yet saved, as the whole tour. */
  tour?: Tour;
  selected?: string | null;
  /** Viewport centre and zoom, in OpenSeadragon's viewport coordinates. */
  view?: { x: number; y: number; zoom: number };
}

const key = (slug: string) => PREFIX + slug;

export function readRecovery(slug: string): Recovery {
  try {
    const raw = localStorage.getItem(key(slug));
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return {};
    const r = value as Recovery;
    const tour =
      r.tour && typeof r.version === 'string' && Array.isArray(r.tour.frames) ? r.tour : undefined;
    const view =
      r.view && [r.view.x, r.view.y, r.view.zoom].every(Number.isFinite) && r.view.zoom > 0
        ? r.view
        : undefined;
    return {
      ...(tour ? { tour, version: r.version } : {}),
      ...(typeof r.selected === 'string' ? { selected: r.selected } : {}),
      ...(view ? { view } : {}),
    };
  } catch {
    // Unreadable or not JSON: start clean.
    return {};
  }
}

export function writeRecovery(slug: string, value: Recovery): void {
  try {
    localStorage.setItem(key(slug), JSON.stringify(value));
  } catch {
    // Storage full or blocked: the editor works on without recovery.
  }
}

/** Drops this tour's unsaved edits, keeping the selection and view. */
export function forgetEdits(slug: string): void {
  const rest = readRecovery(slug);
  delete rest.tour;
  delete rest.version;
  writeRecovery(slug, rest);
}

/**
 * The tour to start the session from: tour.json as loaded, or, when unsaved edits are waiting,
 * the version they were made from, with the edits to apply on top.
 */
export function startingPoint(
  loaded: LoadedTour,
  recovery: Recovery,
): { loaded: LoadedTour; edits: Tour | null } {
  const { tour, version } = recovery;
  if (!tour || !version || sameJson(tour, loaded.tour)) return { loaded, edits: null };
  return { loaded: { ...loaded, version }, edits: tour };
}

/** JSON equality that ignores key order. */
export function sameJson(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Keeps this tour's unsaved edits in storage as the session changes, and drops them once saved.
 * `update` writes the rest of the recovery state alongside, for the editor's selection and
 * view; on its own, this keeps only the edits (the review page has no view to keep).
 */
export function keepEdits(
  slug: string,
  session: TourSession,
  signal: AbortSignal,
): (change: Partial<Recovery>) => void {
  let state = readRecovery(slug);
  const update = (change: Partial<Recovery>) => {
    if (signal.aborted) return;
    state = { ...state, ...change };
    writeRecovery(slug, state);
  };
  const saveEdits = () => {
    if (session.status !== 'saved') {
      update({ tour: session.tour, version: session.version });
    } else if (state.tour) {
      delete state.tour;
      delete state.version;
      update({});
    }
  };
  session.on('change', saveEdits);
  session.on('status', saveEdits);
  return update;
}
