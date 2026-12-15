/**
 * Screen 2, the Library: the workspace's source images with their tile caches, and its tours.
 * With no sources yet it shows the first-run state (screen 1): where the workspace is, what
 * goes in `sources/`, and how to start the app on another folder.
 */
import { estimateTileCache } from '../../shared/estimates.ts';
import { formatBytes } from '../../shared/format.ts';
import { sourceRelativePath, sourceTitle } from '../../shared/source-name.ts';
import { DEFAULT_OUTPUT } from '../../shared/tour/presets.ts';
import {
  api,
  createTour,
  type CacheInfo,
  type JobList,
  type LibrarySource,
  type TourSummary,
  type WorkspaceInfo,
} from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';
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

export const library: Screens['library'] = async (ctx) => {
  const { root, i18n, signal } = ctx;
  const main = h.main({ class: 'page library', 'aria-busy': 'true' });
  const header = topbar(i18n);
  root.append(header, main);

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

  const locale = i18n.language;
  const tileBytes = data.caches.reduce((sum, c) => sum + c.bytes, 0);
  header.append(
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

  if (data.sources.length === 0) {
    main.append(firstRun(ctx, data.workspace));
  } else {
    main.append(sourcesSection(ctx, data));
  }
  main.append(toursSection(i18n, data.tours));
};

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
      h.td({ class: 'action' }, sourceAction(ctx, source, tiling)),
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

function sourceAction(
  ctx: ScreenContext,
  source: LibrarySource,
  tiling: string | null,
): Node | null {
  const { i18n } = ctx;
  const cache = source.cache;
  if (!cache) return null;
  const tileHash = toHash({ screen: 'tile', source: source.path });
  if (tiling === source.path) {
    return h.a({ class: 'button button-quiet', href: tileHash }, i18n.t('library.action.follow'));
  }
  if (cache.status === 'none') {
    return h.a({ class: 'button', href: tileHash }, i18n.t('library.action.open'));
  }
  if (cache.status === 'source-changed') {
    return h.a({ class: 'button', href: tileHash }, i18n.t('library.action.rebuild'));
  }
  const button = h.button(
    {
      class: 'button',
      type: 'button',
      on: { click: () => void newTour(ctx, source, button) },
    },
    i18n.t('library.action.newTour'),
  );
  return button;
}

async function newTour(ctx: ScreenContext, source: LibrarySource, button: HTMLButtonElement) {
  const { i18n, signal, go } = ctx;
  if (!source.width || !source.height) return;
  button.disabled = true;
  try {
    const created = await createTour(
      {
        schemaVersion: 1,
        name: i18n.t('library.newTourName', { source: sourceTitle(source.path) }),
        source: {
          path: source.path,
          width: source.width,
          height: source.height,
          fileSize: source.fileSize,
        },
        output: { ...DEFAULT_OUTPUT },
        mode: 'time',
        frames: [],
      },
      signal,
    );
    go({ screen: 'editor', slug: created.slug });
  } catch (err) {
    if (signal.aborted) return;
    button.disabled = false;
    button.after(
      h.p(
        { class: 'error', role: 'alert' },
        i18n.t('library.newTourFailed', { message: (err as Error).message }),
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
                    { class: 'tour', href: toHash({ screen: 'editor', slug: tour.slug }) },
                    ...body,
                  )
                : h.div({ class: 'tour tour-invalid' }, ...body),
            );
          }),
        ),
  );
}
