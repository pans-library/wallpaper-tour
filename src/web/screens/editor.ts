/**
 * Screen 4, the tour editor (v2): the image fills the window, edge to edge, and every control
 * is a small solid island: the title top centre, the minimap top right, the tool bar on the
 * left, the filmstrip at the bottom. Panels are fixed and always shown.
 */
import { api, ApiError, type LibrarySource, type LoadedTour } from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';
import { ADD_FRAME, FrameTool, PAN, type Tool } from '../editor/frame-tool.ts';
import { filmstrip } from '../editor/filmstrip.ts';
import { frameLabel } from '../editor/frame-label.ts';
import { FramesLayer } from '../editor/frames-layer.ts';
import { icon } from '../editor/icons.ts';
import { keepRecovery, restoreView } from '../editor/recovery-sync.ts';
import { forgetEdits, readRecovery, startingPoint } from '../editor/recovery.ts';
import { TourSession } from '../editor/session.ts';
import { titleIsland } from '../editor/title.ts';
import { createViewer, OpenSeadragon, type Viewer } from '../editor/viewer.ts';
import { toHash } from '../routes.ts';

type Ctx = ScreenContext<{ screen: 'editor'; slug: string }>;

/** What the editor exposes on `window.wallpaperTour`, for tests and the browser console. */
export interface EditorHandle {
  viewer: Viewer;
  session: TourSession;
  frames: FrameTool;
}

declare global {
  interface Window {
    wallpaperTour?: { editor?: EditorHandle };
  }
}

export const editor: Screens['editor'] = async (ctx) => {
  const { root, i18n, signal, route } = ctx;

  let loaded: LoadedTour;
  let source: LibrarySource | undefined;
  try {
    const [tour, library] = await Promise.all([
      api<LoadedTour>(`/api/tours/${route.slug}`, { signal }),
      api<{ sources: LibrarySource[] }>('/api/library', { signal }),
    ]);
    loaded = tour;
    source = library.sources.find((s) => s.path === tour.tour.source.path);
  } catch (err) {
    if (signal.aborted) return;
    const notFound = err instanceof ApiError && err.status === 404;
    return problem(
      ctx,
      i18n.t(notFound ? 'editor.notFound.title' : 'editor.loadFailed.title'),
      notFound
        ? i18n.t('editor.notFound.body', { slug: route.slug })
        : i18n.t('editor.loadFailed.body', { message: (err as Error).message }),
    );
  }
  if (signal.aborted) return;

  const tour = loaded.tour;
  const cache = source?.cache;
  if (!source || !cache?.dzi || cache.status === 'source-changed') {
    return problem(
      ctx,
      i18n.t('editor.noTiles.title'),
      i18n.t(source ? 'editor.noTiles.body' : 'editor.noSource.body', { path: tour.source.path }),
      source &&
        h.a(
          { class: 'button', href: toHash({ screen: 'tile', source: source.path }) },
          i18n.t('editor.noTiles.build'),
        ),
    );
  }

  // Unsaved edits from before a refresh go on top of the version they were made from.
  const recovery = readRecovery(route.slug);
  const start = startingPoint(loaded, recovery);
  const session = new TourSession(start.loaded);
  if (start.edits) {
    const edits = start.edits;
    session.change(() => edits);
  }
  const stage = h.div({
    class: 'editor-stage',
    role: 'application',
    'aria-label': i18n.t('editor.image'),
  });
  const minimap = h.div({
    class: 'island minimap',
    role: 'img',
    'aria-label': i18n.t('editor.minimap'),
  });
  const tools = h.nav({ class: 'island tools', 'aria-label': i18n.t('editor.tools.label') });
  const editorRoot = h.div(
    { class: 'editor' },
    stage,
    titleIsland(i18n, session, signal),
    conflictBanner(ctx, session),
    tools,
    minimap,
  );
  root.append(editorRoot);

  const viewer = createViewer(stage, minimap, cache.dzi);
  const layer = new FramesLayer(viewer, stage, minimap);
  const frames = new FrameTool(viewer, session, layer, stage);
  if (recovery.selected && session.tour.frames.some((f) => f.id === recovery.selected)) {
    frames.select(recovery.selected);
  }
  restoreView(viewer, recovery.view);
  keepRecovery(route.slug, session, viewer, frames, signal);
  frameLabel(i18n, viewer, session, frames, layer, stage);
  editorRoot.append(filmstrip(i18n, route.slug, viewer, session, frames, signal));
  toolBar(i18n, tools, frames);
  shortcuts(frames, viewer, signal);
  window.wallpaperTour = { ...window.wallpaperTour, editor: { viewer, session, frames } };
  // Unsaved changes go out when the user leaves the editor or the page.
  addEventListener('pagehide', () => void session.flush(), { signal });
  signal.addEventListener(
    'abort',
    () => {
      void session.flush();
      frames.destroy();
      viewer.destroy();
      if (window.wallpaperTour?.editor?.viewer === viewer) delete window.wallpaperTour.editor;
    },
    { once: true },
  );
};

/** Pan and Add Frame, one of them on at a time; then edge panning, on or off. */
function toolBar(i18n: I18n, bar: HTMLElement, frames: FrameTool) {
  const toolButton = (tool: Tool, glyph: SVGSVGElement, label: string, hint: string) =>
    h.button(
      {
        class: 'tool',
        type: 'button',
        'aria-label': label,
        title: hint,
        on: { click: () => frames.setTool(tool) },
      },
      glyph,
    );
  const pan = toolButton(
    PAN,
    icon('pan'),
    i18n.t('editor.tools.pan'),
    i18n.t('editor.tools.panHint'),
  );
  const add = toolButton(
    ADD_FRAME,
    icon('addFrame'),
    i18n.t('editor.tools.addFrame'),
    i18n.t('editor.tools.addFrameHint'),
  );
  const edge = h.button(
    {
      class: 'tool',
      type: 'button',
      'aria-label': i18n.t('editor.tools.edgePan'),
      title: i18n.t('editor.tools.edgePanHint'),
      on: { click: () => frames.setEdgePan(!frames.edgePan) },
    },
    icon('edgePan'),
  );
  bar.replaceChildren(pan, add, h.span({ class: 'tools-rule', 'aria-hidden': 'true' }), edge);
  const sync = () => {
    pan.setAttribute('aria-pressed', String(frames.tool === PAN));
    add.setAttribute('aria-pressed', String(frames.tool === ADD_FRAME));
    edge.setAttribute('aria-pressed', String(frames.edgePan));
  };
  frames.onChange(sync);
  sync();
}

/**
 * V pan, F add frame, [ and ] previous and next frame, Delete removes the selected frame, Esc
 * stops a drag or deselects. Arrow keys nudge the selected frame by 1 source pixel (Shift for
 * 10) or, with nothing selected, pan the view by a tenth of the window (Shift for half). = and -
 * zoom in and out, 0 shows the whole image. These are the editor's own keys: OpenSeadragon's
 * are off (see createViewer).
 */
function shortcuts(frames: FrameTool, viewer: Viewer, signal: AbortSignal) {
  addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'v') frames.setTool(PAN);
      else if (key === 'f') frames.setTool(ADD_FRAME);
      else if (key === '[') frames.step(-1);
      else if (key === ']') frames.step(1);
      else if (key in NUDGE) {
        const [dx, dy] = NUDGE[key]!;
        if (frames.selected) {
          const by = e.shiftKey ? 10 : 1;
          frames.nudge(dx * by, dy * by);
        } else {
          const vp = viewer.viewport;
          const { width, height } = vp.getBounds();
          const step = e.shiftKey ? PAN_STEP_SHIFT : PAN_STEP;
          vp.panBy(new OpenSeadragon.Point(dx * width * step, dy * height * step));
          vp.applyConstraints();
        }
      } else if (key === '=' || key === '+') zoomBy(viewer, ZOOM_STEP);
      else if (key === '-') zoomBy(viewer, 1 / ZOOM_STEP);
      else if (key === '0') viewer.viewport.goHome();
      else if (key === 'delete' || key === 'backspace') frames.removeSelected();
      else if (key === 'escape') {
        if (!frames.cancel()) frames.select(null);
      } else return;
      e.preventDefault();
    },
    { signal },
  );
}

/** How far an arrow key pans with nothing selected, as a share of the window. */
const PAN_STEP = 0.1;
const PAN_STEP_SHIFT = 0.5;
/** How much = and - zoom per press. */
const ZOOM_STEP = 1.5;

/** Zooms about the centre of the view, within the viewer's limits. */
function zoomBy(viewer: Viewer, factor: number) {
  viewer.viewport.zoomBy(factor);
  viewer.viewport.applyConstraints();
}

const NUDGE: Record<string, [number, number]> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};

/** Shortcuts never fire while typing in a field. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/**
 * Shown when a save was refused because the file changed since this tab loaded it. Saving stops
 * until the user picks a side.
 */
function conflictBanner(ctx: Ctx, session: TourSession): HTMLElement {
  const { i18n, go, route } = ctx;
  const banner = h.div({ class: 'island conflict', role: 'alertdialog', hidden: true });
  session.on('conflict', (current) => {
    banner.replaceChildren(
      h.p({ class: 'conflict-title' }, i18n.t('editor.conflict.title')),
      h.p({}, i18n.t('editor.conflict.body')),
      h.div(
        { class: 'actions' },
        h.button(
          {
            class: 'button',
            type: 'button',
            on: {
              click: () => {
                banner.hidden = true;
                void session.keepMine(current);
              },
            },
          },
          i18n.t('editor.conflict.keepMine'),
        ),
        h.button(
          {
            class: 'button button-quiet',
            type: 'button',
            // Opening the editor again loads the file as it is on disk, without this tab's
            // edits waiting in storage.
            on: {
              click: () => {
                forgetEdits(route.slug);
                go(route, { replace: true });
              },
            },
          },
          i18n.t('editor.conflict.loadSaved'),
        ),
      ),
    );
    banner.setAttribute('aria-label', i18n.t('editor.conflict.title'));
    banner.hidden = false;
  });
  return banner;
}

/** A page in place of the editor, when it can't open. */
function problem({ root, i18n }: Ctx, title: string, body: string, action?: Node | null) {
  root.append(
    topbar(i18n, { back: true }),
    h.main(
      { class: 'page' },
      h.h1({}, title),
      h.p({ class: 'lead' }, body),
      h.div(
        { class: 'actions' },
        action ?? null,
        h.a({ class: 'button button-quiet', href: '#/' }, i18n.t('shell.back')),
      ),
    ),
  );
}
