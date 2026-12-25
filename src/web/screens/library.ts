/**
 * Screen 2, the Library: the workspace's source images with their tile caches, and its tours.
 * With no sources yet it shows the first-run state (screen 1): where the workspace is, what
 * goes in `sources/`, and how to start the app on another folder. Under either are the credits.
 */
import { estimateTileCache } from '../../shared/estimates.ts';
import { formatBytes } from '../../shared/format.ts';
import { sourceRelativePath, sourceTitle } from '../../shared/source-name.ts';
import {
  api,
  ApiError,
  clearCache,
  type CacheInfo,
  type JobList,
  type LibrarySource,
  type TourSummary,
  type WorkspaceInfo,
} from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { credits, CREDITS_TITLE_ID } from '../components/credits.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';
import { startTour } from '../new-tour.ts';
import { toHash } from '../routes.ts';

interface LibraryData {
  workspace: WorkspaceInfo;
  sources: LibrarySource[];
  caches: CacheInfo[];
  tours: TourSummary[];
  jobs: JobList;
}

async function load(signal: AbortSignal): Promise<LibraryData> {
  const [workspace, { sources }, { caches }, { tours }, jobs] = await Promise.all([
    api<WorkspaceInfo>('/api/workspace', { signal }),
    api<{ sources: LibrarySource[] }>('/api/library', { signal }),
    api<{ caches: CacheInfo[] }>('/api/caches', { signal }),
    api<{ tours: TourSummary[] }>('/api/tours', { signal }),
    api<JobList>('/api/jobs', { signal }),
  ]);
  return { workspace, sources, caches, tours, jobs };
}

/** How often the Library checks the workspace again: often while a job runs, else gently. */
export const REFRESH_BUSY_MS = 2_000;
export const REFRESH_IDLE_MS = 5_000;

export const library: Screens['library'] = async (ctx) => {
  const { root, i18n, signal } = ctx;
  const main = h.main({ class: 'page library', 'aria-busy': 'true' });
  const header = topbar(i18n);
  const details = h.span({ class: 'topbar-details' });
  header.append(details);
  // Outside `main`, so that it stays put, with any focus in it, while the lists are redrawn.
  const footer = h.footer(
    { class: 'library-credits' },
    h.section({ 'aria-labelledby': CREDITS_TITLE_ID }, ...credits(i18n)),
  );
  root.append(header, main, footer);

  let data: LibraryData;
  try {
    data = await load(signal);
  } catch (err) {
    if (signal.aborted) return;
    main.removeAttribute('aria-busy');
    main.append(
      h.h1({}, i18n.t('library.error.title')),
      h.p({ class: 'lead' }, i18n.t('library.error.body', { message: (err as Error).message })),
      h.button(
        { class: 'button', type: 'button', on: { click: () => ctx.go({ screen: 'library' }) } },
        i18n.t('library.checkAgain'),
      ),
    );
    return;
  }
  if (signal.aborted) return;
  main.removeAttribute('aria-busy');
  render(ctx, details, main, data);
  keepFresh(ctx, details, main, data);
};

/** Draws the topbar details and the page from `data`, replacing what was there. */
function render(ctx: ScreenContext, details: HTMLElement, main: HTMLElement, data: LibraryData) {
  const { i18n } = ctx;
  const locale = i18n.language;
  const tileBytes = data.caches.reduce((sum, c) => sum + c.bytes, 0);
  details.replaceChildren(
    h.span({ class: 'topbar-detail', 'data-testid': 'workspace-path' }, data.workspace.path),
    h.span(
      { class: 'topbar-detail topbar-end' },
      data.workspace.freeBytes === null
        ? i18n.t('library.usageTilesOnly', { tiles: formatBytes(tileBytes, locale) })
        : i18n.t('library.usage', {
            tiles: formatBytes(tileBytes, locale),
            free: formatBytes(data.workspace.freeBytes, locale),
          }),
    ),
  );
  main.replaceChildren(
    data.sources.length === 0 ? firstRun(ctx, data.workspace) : sourcesSection(ctx, data),
    toursSection(i18n, data.tours),
  );
}

/**
 * Checks the workspace again on a timer while the Library is open, so tiling progress, images
 * added to or removed from `sources/`, and caches deleted by hand show up without a reload.
 * Redraws only when something changed, and never under a pointer that is pressed or while a
 * New tour request is in flight, so a click is not lost to a redraw. Keyboard focus moves to the
 * redrawn control with the same `data-key`. Pauses while the tab is hidden.
 */
function keepFresh(
  ctx: ScreenContext,
  details: HTMLElement,
  main: HTMLElement,
  first: LibraryData,
) {
  const { signal } = ctx;
  let shown = JSON.stringify(first);
  let busy = first.jobs.running !== null;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    clearTimeout(timer);
    if (signal.aborted || document.hidden) return;
    timer = setTimeout(() => void tick(), busy ? REFRESH_BUSY_MS : REFRESH_IDLE_MS);
  };
  const tick = async () => {
    let next: LibraryData;
    try {
      next = await load(signal);
    } catch {
      // Offline for a moment or the server restarting: keep what is shown and try again.
      schedule();
      return;
    }
    if (signal.aborted) return;
    busy = next.jobs.running !== null;
    const json = JSON.stringify(next);
    if (json !== shown && !pressed && !main.querySelector('button:disabled')) {
      shown = json;
      const key = (document.activeElement as HTMLElement | null)?.dataset.key;
      render(ctx, details, main, next);
      if (key) main.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
    }
    schedule();
  };

  main.addEventListener('pointerdown', () => (pressed = true), { signal });
  window.addEventListener('pointerup', () => (pressed = false), { signal });
  window.addEventListener('pointercancel', () => (pressed = false), { signal });
  document.addEventListener(
    'visibilitychange',
    () => (document.hidden ? clearTimeout(timer) : void tick()),
    { signal },
  );
  signal.addEventListener('abort', () => clearTimeout(timer));
  schedule();
}

function firstRun({ i18n, go }: ScreenContext, workspace: WorkspaceInfo): HTMLElement {
  return h.section(
    { class: 'first-run', 'aria-labelledby': 'first-run-title' },
    h.div({ class: 'kicker' }, i18n.t('library.firstRun.kicker')),
    h.h1({ id: 'first-run-title' }, i18n.t('library.firstRun.title')),
    h.p({ class: 'lead' }, i18n.t('library.firstRun.body')),
    h.dl(
      { class: 'facts' },
      h.dt({}, i18n.t('library.firstRun.workspace')),
      h.dd({}, h.code({}, workspace.path)),
      h.dt({}, i18n.t('library.firstRun.sources')),
      h.dd({}, h.code({}, i18n.t('library.firstRun.sourcesFolder', { workspace: workspace.path }))),
    ),
    h.p({}, i18n.t('library.firstRun.formats')),
    h.p({ class: 'hint' }, i18n.t('library.firstRun.otherFolder')),
    h.button(
      { class: 'button', type: 'button', on: { click: () => go({ screen: 'library' }) } },
      i18n.t('library.checkAgain'),
    ),
  );
}

function sourcesSection(ctx: ScreenContext, data: LibraryData): HTMLElement {
  const { i18n } = ctx;
  const cacheBytes = new Map(data.caches.map((c) => [c.name, c.bytes]));
  const running = data.jobs.running;
  const tiling = running?.kind === 'tile' ? (running.params as { source: string }).source : null;

  const rows = data.sources.map((source) => {
    const pixels =
      source.width && source.height
        ? i18n.t('library.pixels', { width: source.width, height: source.height })
        : i18n.t('library.unreadable');
    return h.tr(
      {},
      h.th(
        { scope: 'row' },
        h.span({ class: 'source-title' }, sourceTitle(source.path)),
        h.span({ class: 'source-path' }, sourceRelativePath(source.path)),
      ),
      h.td({ class: 'num' }, pixels),
      h.td({ class: 'num' }, formatBytes(source.fileSize, i18n.language)),
      h.td({}, cacheCell(i18n, source, cacheBytes, tiling === source.path ? running : null)),
      h.td(
        { class: 'action' },
        tiling !== source.path && clearAction(ctx, source, cacheBytes),
        sourceAction(ctx, source, tiling, tourFor(data.tours, source)),
      ),
    );
  });

  return h.section(
    { class: 'sources', 'aria-labelledby': 'sources-title' },
    h.div(
      { class: 'section-head' },
      h.h1({ id: 'sources-title' }, i18n.t('library.title')),
      h.span({ class: 'hint' }, i18n.t('library.addHint')),
    ),
    h.div(
      { class: 'table-wrap' },
      h.table(
        { class: 'table' },
        h.thead(
          {},
          h.tr(
            {},
            h.th({ scope: 'col' }, i18n.t('library.column.image')),
            h.th({ scope: 'col', class: 'num' }, i18n.t('library.column.pixels')),
            h.th({ scope: 'col', class: 'num' }, i18n.t('library.column.file')),
            h.th({ scope: 'col' }, i18n.t('library.column.cache')),
            h.th({ scope: 'col', class: 'action' }, i18n.t('library.column.action')),
          ),
        ),
        h.tbody({}, ...rows),
      ),
    ),
  );
}

function cacheCell(
  i18n: I18n,
  source: LibrarySource,
  cacheBytes: Map<string, number>,
  job: JobList['running'],
): HTMLElement {
  const locale = i18n.language;
  if (job) {
    const percent =
      job.progress && job.progress.total > 0 ? job.progress.done / job.progress.total : 0;
    return h.span({ class: 'status status-busy' }, i18n.t('library.cache.tiling', { percent }));
  }
  const cache = source.cache;
  if (!cache) return h.span({ class: 'status status-muted' }, '—');
  const size = cacheBytes.get(cache.name);
  const sizeText = size === undefined ? '' : formatBytes(size, locale);
  switch (cache.status) {
    case 'ready':
      return h.span(
        {},
        h.span({ class: 'status status-ok' }, i18n.t('library.cache.ready')),
        sizeText &&
          h.span({ class: 'status-detail' }, i18n.t('library.cache.size', { size: sizeText })),
      );
    case 'stale':
      return h.span(
        { title: i18n.t('library.cache.staleHint') },
        h.span({ class: 'status status-warn' }, i18n.t('library.cache.stale')),
        sizeText &&
          h.span({ class: 'status-detail' }, i18n.t('library.cache.size', { size: sizeText })),
      );
    case 'source-changed':
      return h.span({ class: 'status status-warn' }, i18n.t('library.cache.sourceChanged'));
    case 'none': {
      const estimate =
        source.width && source.height
          ? formatBytes(estimateTileCache({ width: source.width, height: source.height }), locale)
          : null;
      return h.span(
        {},
        h.span({ class: 'status status-muted' }, i18n.t('library.cache.none')),
        estimate &&
          h.span({ class: 'status-detail' }, i18n.t('library.cache.estimate', { size: estimate })),
      );
    }
  }
}

/**
 * The tour to open from a source's row: the most recently saved one that can be opened. The
 * server lists tours newest first.
 */
function tourFor(tours: TourSummary[], source: LibrarySource): TourSummary | undefined {
  return tours.find((tour) => tour.valid && tour.sourcePath === source.path);
}

function sourceAction(
  ctx: ScreenContext,
  source: LibrarySource,
  tiling: string | null,
  tour: TourSummary | undefined,
): Node | null {
  const { i18n } = ctx;
  const cache = source.cache;
  if (!cache) return null;
  const tileHash = toHash({ screen: 'tile', source: source.path });
  const key = source.path;
  if (tiling === source.path) {
    return h.a(
      { class: 'button button-quiet', href: tileHash, 'data-key': key },
      i18n.t('library.action.follow'),
    );
  }
  if (cache.status === 'none') {
    return h.a({ class: 'button', href: tileHash, 'data-key': key }, i18n.t('library.action.open'));
  }
  if (cache.status === 'source-changed') {
    return h.a(
      { class: 'button', href: tileHash, 'data-key': key },
      i18n.t('library.action.rebuild'),
    );
  }
  if (tour) {
    return h.a(
      { class: 'button', href: toHash({ screen: 'editor', slug: tour.slug }), 'data-key': key },
      i18n.t('library.action.openTour'),
    );
  }
  const button = h.button(
    {
      class: 'button',
      type: 'button',
      'data-key': key,
      on: { click: () => void newTour(ctx, source, button) },
    },
    i18n.t('library.action.newTour'),
  );
  return button;
}

/** Clear tiles, for a row with a cache on disk. Asks first, in a dialog showing its size. */
function clearAction(
  ctx: ScreenContext,
  source: LibrarySource,
  cacheBytes: Map<string, number>,
): HTMLElement | null {
  const cache = source.cache;
  if (!cache || cache.status === 'none') return null;
  const { i18n } = ctx;
  return h.button(
    {
      class: 'button button-quiet',
      type: 'button',
      'data-key': `clear:${source.path}`,
      on: { click: () => confirmClear(ctx, source, cacheBytes.get(cache.name)) },
    },
    i18n.t('library.action.clear'),
  );
}

function confirmClear(ctx: ScreenContext, source: LibrarySource, bytes: number | undefined) {
  const { i18n, signal, go, root } = ctx;
  const name = source.cache!.name;
  const size = bytes === undefined ? null : formatBytes(bytes, i18n.language);
  const error = h.p({ class: 'error', role: 'alert', hidden: true });
  const cancel = h.button(
    { class: 'button button-quiet', type: 'button', on: { click: () => dialog.close() } },
    i18n.t('library.clear.cancel'),
  );
  const confirm = h.button(
    { class: 'button button-danger', type: 'button', on: { click: () => void run() } },
    i18n.t('library.clear.confirm'),
  );
  const dialog = h.dialog(
    {
      class: 'dialog',
      'aria-labelledby': 'clear-title',
      on: { close: () => dialog.remove() },
    },
    h.h2(
      { id: 'clear-title' },
      i18n.t('library.clear.title', { source: sourceTitle(source.path) }),
    ),
    h.p(
      {},
      size === null ? i18n.t('library.clear.bodyNoSize') : i18n.t('library.clear.body', { size }),
    ),
    error,
    h.div({ class: 'dialog-actions' }, cancel, confirm),
  );
  signal.addEventListener('abort', () => dialog.close());
  root.append(dialog);
  dialog.showModal();
  cancel.focus();

  async function run() {
    confirm.disabled = true;
    cancel.disabled = true;
    try {
      await clearCache(name, signal);
      dialog.close();
      go({ screen: 'library' });
    } catch (err) {
      if (signal.aborted) return;
      confirm.disabled = false;
      cancel.disabled = false;
      error.hidden = false;
      error.textContent =
        err instanceof ApiError && err.status === 409
          ? i18n.t('library.clear.busy')
          : i18n.t('library.clear.failed', { message: (err as Error).message });
    }
  }
}

async function newTour(ctx: ScreenContext, source: LibrarySource, button: HTMLButtonElement) {
  button.disabled = true;
  try {
    await startTour(ctx, source);
  } catch (err) {
    if (ctx.signal.aborted) return;
    button.disabled = false;
    button.after(
      h.p(
        { class: 'error', role: 'alert' },
        ctx.i18n.t('library.newTourFailed', { message: (err as Error).message }),
      ),
    );
  }
}

function toursSection(i18n: I18n, tours: TourSummary[]): HTMLElement {
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  return h.section(
    { class: 'tours', 'aria-labelledby': 'tours-title' },
    h.h2({ id: 'tours-title' }, i18n.t('library.tours.title')),
    tours.length === 0
      ? h.p({ class: 'hint' }, i18n.t('library.tours.empty'))
      : h.ul(
          { class: 'tour-list' },
          ...tours.map((tour) => {
            const details = [
              i18n.t('library.tours.frames', { count: tour.frames }),
              tour.output && i18n.t('library.pixels', tour.output),
              i18n.t('library.tours.saved', { date: date.format(new Date(tour.modified)) }),
            ].filter(Boolean);
            const body = [
              h.span({ class: 'tour-name' }, tour.name),
              tour.valid
                ? h.span({ class: 'tour-details' }, details.join(i18n.t('library.separator')))
                : h.span({ class: 'tour-details status-warn' }, i18n.t('library.tours.invalid')),
            ];
            return h.li(
              {},
              tour.valid
                ? h.a(
                    {
                      class: 'tour',
                      href: toHash({ screen: 'editor', slug: tour.slug }),
                      'data-key': `tour:${tour.slug}`,
                    },
                    ...body,
                  )
                : h.div({ class: 'tour tour-invalid' }, ...body),
            );
          }),
        ),
  );
}
