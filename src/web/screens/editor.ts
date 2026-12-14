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
import { createViewer, type Viewer } from '../editor/viewer.ts';
import { toHash } from '../routes.ts';

type Ctx = ScreenContext<{ screen: 'editor'; slug: string }>;

/** What the editor exposes on `window.wallpaperTour`, for tests and the browser console. */
export interface EditorHandle {
  viewer: Viewer;
  tour: LoadedTour;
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
      titleIsland(i18n, loaded),
      toolBar(i18n),
      minimap,
      filmstrip(ctx),
    ),
  );

  const viewer = createViewer(stage, minimap, cache.dzi);
  window.wallpaperTour = { ...window.wallpaperTour, editor: { viewer, tour: loaded } };
  signal.addEventListener(
    'abort',
    () => {
      viewer.destroy();
      if (window.wallpaperTour?.editor?.viewer === viewer) delete window.wallpaperTour.editor;
    },
    { once: true },
  );
};

function titleIsland(i18n: I18n, loaded: LoadedTour): HTMLElement {
  const { tour } = loaded;
  return h.header(
    { class: 'island title-island' },
    h.a({ class: 'back', href: toHash({ screen: 'library' }), 'aria-label': i18n.t('shell.back') }),
    h.h1({ class: 'tour-title', title: tour.name }, tour.name),
    h.span(
      { class: 'tour-size' },
      i18n.t('library.pixels', { width: tour.output.width, height: tour.output.height }),
    ),
    tour.source.credit &&
      h.span({ class: 'tour-credit', title: tour.source.credit }, tour.source.credit),
  );
}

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
