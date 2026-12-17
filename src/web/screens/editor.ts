/**
 * Screen 4, the tour editor (v2): the image fills the window, edge to edge, and every control
 * is a small solid island: the title top centre, the minimap top right, the tool bar on the
 * left, the filmstrip at the bottom. Panels are fixed and always shown.
 */
import { api, ApiError, type LibrarySource, type LoadedTour } from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';
import { icon } from '../editor/icons.ts';
import { TourSession } from '../editor/session.ts';
import { titleIsland } from '../editor/title.ts';
import { createViewer, type Viewer } from '../editor/viewer.ts';
import { toHash } from '../routes.ts';

type Ctx = ScreenContext<{ screen: 'editor'; slug: string }>;

/** What the editor exposes on `window.wallpaperTour`, for tests and the browser console. */
export interface EditorHandle {
  viewer: Viewer;
  session: TourSession;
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

  const session = new TourSession(loaded);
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
  root.append(
    h.div(
      { class: 'editor' },
      stage,
      titleIsland(i18n, session, signal),
      conflictBanner(ctx, session),
      toolBar(i18n),
      minimap,
      filmstrip(ctx),
    ),
  );

  const viewer = createViewer(stage, minimap, cache.dzi);
  window.wallpaperTour = { ...window.wallpaperTour, editor: { viewer, session } };
  // Unsaved changes go out when the user leaves the editor or the page.
  addEventListener('pagehide', () => void session.flush(), { signal });
  signal.addEventListener(
    'abort',
    () => {
      void session.flush();
      viewer.destroy();
      if (window.wallpaperTour?.editor?.viewer === viewer) delete window.wallpaperTour.editor;
    },
    { once: true },
  );
};

function toolBar(i18n: I18n): HTMLElement {
  return h.nav(
    { class: 'island tools', 'aria-label': i18n.t('editor.tools.label') },
    h.button(
      {
        class: 'tool',
        type: 'button',
        'aria-pressed': 'true',
        'aria-label': i18n.t('editor.tools.pan'),
        title: i18n.t('editor.tools.panHint'),
      },
      icon('pan'),
    ),
  );
}

function filmstrip({ i18n, route }: Ctx): HTMLElement {
  return h.section(
    { class: 'island filmstrip', 'aria-label': i18n.t('editor.filmstrip.label') },
    h.p({ class: 'filmstrip-empty' }, i18n.t('editor.filmstrip.empty')),
    h.span({ class: 'filmstrip-rule', 'aria-hidden': 'true' }),
    h.a(
      { class: 'button filmstrip-review', href: toHash({ screen: 'review', slug: route.slug }) },
      i18n.t('editor.filmstrip.review'),
    ),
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
            // Opening the editor again loads the file as it is on disk.
            on: { click: () => go(route, { replace: true }) },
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
