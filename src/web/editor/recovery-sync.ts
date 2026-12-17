/**
 * Keeps the editor's recovery state (see recovery.ts) up to date as the user works, and puts
 * the view back after a refresh.
 */
import type { FrameTool } from './frame-tool.ts';
import { readRecovery, writeRecovery, type Recovery } from './recovery.ts';
import type { TourSession } from './session.ts';
import { OpenSeadragon, type Viewer } from './viewer.ts';

/** How long the view must rest before its position is written. */
const VIEW_DELAY_MS = 250;

/** Keeps this tour's recovery state up to date as the user works. */
export function keepRecovery(
  slug: string,
  session: TourSession,
  viewer: Viewer,
  tool: FrameTool,
  signal: AbortSignal,
): void {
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
  tool.onChange(() => update({ selected: tool.selected }));

  let timer: ReturnType<typeof setTimeout> | undefined;
  viewer.addHandler('viewport-change', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const vp = viewer.viewport;
      const c = vp.getCenter(false);
      update({ view: { x: c.x, y: c.y, zoom: vp.getZoom(false) } });
    }, VIEW_DELAY_MS);
  });
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
}

/** Puts the view back where it was, once the image is open. */
export function restoreView(viewer: Viewer, view: Recovery['view']): void {
  if (!view) return;
  viewer.addOnceHandler('open', () => {
    const vp = viewer.viewport;
    vp.zoomTo(view.zoom, undefined, true);
    vp.panTo(new OpenSeadragon.Point(view.x, view.y), true);
  });
}
