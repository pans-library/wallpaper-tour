/**
 * Screen 3, the tile job (layout 3A): progress for one source's tile build, with a side panel
 * on how tiling works, the projects it's built on and the AI disclosure. Deliberately static,
 * no image or animation, so the machine's CPU and memory go to the job. When the build finishes
 * while this page watches, a tour is started and the editor opens.
 */
import { smoothEta, type EtaState } from '../../shared/eta.ts';
import { formatDuration } from '../../shared/format.ts';
import type { JobInfo } from '../../shared/jobs.ts';
import { sourceRelativePath } from '../../shared/source-name.ts';
import { api, ApiError, type JobList, type LibrarySource } from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h, type Child } from '../dom.ts';
import { followJob } from '../job-stream.ts';
import { startTour } from '../new-tour.ts';
import { toHash } from '../routes.ts';

type Ctx = ScreenContext<{ screen: 'tile'; source: string }>;

export const tileJob: Screens['tile'] = async (ctx) => {
  const { root, i18n, route } = ctx;
  const file = sourceRelativePath(route.source);
  const panel = h.div({ class: 'tile-main', 'aria-live': 'polite' });
  root.append(
    topbar(i18n, { back: true, details: [i18n.t('tileJob.topbar', { file })] }),
    h.main({ class: 'page tile-page' }, panel, aside(i18n)),
  );
  await begin(ctx, panel, file);
};

/** Works out where this source stands and shows it: follow a job, start one, or say why not. */
async function begin(ctx: Ctx, panel: HTMLElement, file: string): Promise<void> {
  const { i18n, signal, route } = ctx;
  const show = (...children: Child[]) =>
    panel.replaceChildren(...(children.filter(Boolean) as Node[]));
  const retry = () => void begin(ctx, panel, file);

  let source: LibrarySource | undefined;
  let jobs: JobList;
  try {
    const [library, list] = await Promise.all([
      api<{ sources: LibrarySource[] }>('/api/library', { signal }),
      api<JobList>('/api/jobs', { signal }),
    ]);
    source = library.sources.find((s) => s.path === route.source);
    jobs = list;
  } catch (err) {
    if (signal.aborted) return;
    return show(
      ...failure(i18n, (err as Error).message),
      button(i18n.t('tileJob.tryAgain'), retry),
    );
  }
  if (signal.aborted) return;

  if (!source) {
    return show(
      ...message(i18n.t('tileJob.missing.title'), i18n.t('tileJob.missing.body', { file })),
      backLink(i18n),
    );
  }
  const running = jobs.running;
  if (running?.kind === 'tile' && tileSource(running) === route.source) {
    return watch(ctx, panel, file, source, running);
  }
  if (running) {
    const other = running.kind === 'tile' ? tileSource(running) : null;
    return show(
      ...message(i18n.t('tileJob.busy.title'), i18n.t('tileJob.busy.body')),
      h.div(
        { class: 'actions' },
        other &&
          h.a(
            { class: 'button', href: toHash({ screen: 'tile', source: other }) },
            i18n.t('tileJob.busy.follow'),
          ),
        button(i18n.t('tileJob.tryAgain'), retry, true),
      ),
    );
  }

  const status = source.cache?.status;
  if (status === 'ready' || status === 'stale') {
    return show(
      ...(status === 'ready'
        ? message(i18n.t('tileJob.ready.title'), i18n.t('tileJob.ready.body', { file }))
        : message(i18n.t('tileJob.stale.title'), i18n.t('tileJob.stale.body', { file }))),
      h.div(
        { class: 'actions' },
        button(
          i18n.t('library.action.newTour'),
          () => void startTour(ctx, source, { replace: true }),
        ),
        status === 'stale' &&
          button(
            i18n.t('library.action.rebuild'),
            () => void start(ctx, panel, file, source),
            true,
          ),
      ),
    );
  }
  if (!source.cache) {
    return show(...failure(i18n, i18n.t('library.unreadable')), backLink(i18n));
  }
  await start(ctx, panel, file, source);
}

async function start(ctx: Ctx, panel: HTMLElement, file: string, source: LibrarySource) {
  const { i18n, signal } = ctx;
  panel.replaceChildren(h.p({ class: 'lead' }, i18n.t('tileJob.starting')));
  try {
    const job = await api<JobInfo>('/api/jobs', {
      body: { kind: 'tile', source: source.path },
      signal,
    });
    watch(ctx, panel, file, source, job);
  } catch (err) {
    if (signal.aborted) return;
    // Someone else started a job first (another tab, or the CLI's setup): show where that stands.
    if (err instanceof ApiError && err.status === 409) return void begin(ctx, panel, file);
    panel.replaceChildren(
      ...failure(i18n, (err as Error).message),
      button(i18n.t('tileJob.tryAgain'), () => void begin(ctx, panel, file)),
    );
  }
}

/** The running view: progress bar, figures and Cancel, updated from the job's event stream. */
function watch(ctx: Ctx, panel: HTMLElement, file: string, source: LibrarySource, job: JobInfo) {
  const { i18n, signal } = ctx;
  const locale = i18n.language;
  const bar = h.progress({
    class: 'progress',
    max: 1,
    value: 0,
    'aria-label': i18n.t('tileJob.progressLabel'),
  });
  const figures = h.span({ 'data-testid': 'tile-progress' });
  const eta = h.span({});
  const tiles = h.dd({});
  const elapsed = h.dd({});
  const cancel = button(
    i18n.t('tileJob.cancel'),
    async () => {
      cancel.disabled = true;
      cancel.textContent = i18n.t('tileJob.cancelling');
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE', signal }).catch(
        () => {
          cancel.disabled = false;
          cancel.textContent = i18n.t('tileJob.cancel');
        },
      );
    },
    true,
  );

  panel.replaceChildren(
    h.div({ class: 'kicker' }, i18n.t('tileJob.kicker')),
    h.h1({}, i18n.t('tileJob.title', { file })),
    h.div({ class: 'progress-block' }, bar, h.div({ class: 'progress-row' }, figures, eta)),
    h.dl(
      { class: 'stats' },
      h.div({}, h.dt({}, i18n.t('tileJob.stats.tiles')), tiles),
      h.div({}, h.dt({}, i18n.t('tileJob.stats.elapsed')), elapsed),
    ),
    h.p({ class: 'lead' }, i18n.t('tileJob.note')),
    h.div({ class: 'actions' }, cancel),
  );

  let smoothed: EtaState | null = null;
  const started = Date.parse(job.startedAt);
  // `started` is the server's clock and `end` may be the browser's, so the difference can come
  // out below zero; whole seconds keep the counter from stepping back between ticks and events.
  const showElapsed = (end: number) => {
    elapsed.textContent = formatDuration(Math.max(0, Math.floor((end - started) / 1000)), locale);
  };
  const render = (info: JobInfo) => {
    const p = info.progress;
    const fraction = p && p.total > 0 ? p.done / p.total : 0;
    bar.value = fraction;
    figures.textContent = p
      ? i18n.t('tileJob.progress', { percent: fraction, done: p.done, total: p.total })
      : i18n.t('tileJob.starting');
    smoothed = smoothEta(smoothed, p?.etaSeconds ?? null, Date.now());
    eta.textContent = smoothed
      ? i18n.t('tileJob.eta', { time: formatDuration(Math.ceil(smoothed.seconds), locale) })
      : i18n.t('tileJob.etaUnknown');
    tiles.textContent = p ? new Intl.NumberFormat(locale).format(p.done) : '0';
    showElapsed(info.finishedAt ? Date.parse(info.finishedAt) : Date.now());
  };
  render(job);
  // Progress can pause for a while (libvips reads a striped TIFF from the top), so the clock
  // keeps counting between events. Once a second keeps the page light.
  const tick = setInterval(() => showElapsed(Date.now()), 1000);
  signal.addEventListener('abort', () => clearInterval(tick), { once: true });

  followJob(job.id, {
    signal,
    onUpdate: (info) => {
      if (info.state !== 'running') clearInterval(tick);
      render(info);
      if (info.state === 'done') {
        panel.replaceChildren(h.p({ class: 'lead' }, i18n.t('tileJob.done')));
        startTour(ctx, source, { replace: true }).catch((err: unknown) => {
          if (signal.aborted) return;
          panel.replaceChildren(...failure(i18n, (err as Error).message), backLink(i18n));
        });
      } else if (info.state === 'cancelled') {
        panel.replaceChildren(
          ...message(i18n.t('tileJob.cancelled.title'), i18n.t('tileJob.cancelled.body')),
          h.div(
            { class: 'actions' },
            button(i18n.t('tileJob.startAgain'), () => void start(ctx, panel, file, source)),
            backLink(i18n),
          ),
        );
      } else if (info.state === 'failed') {
        panel.replaceChildren(
          ...failure(i18n, info.error?.message ?? ''),
          h.div(
            { class: 'actions' },
            button(i18n.t('tileJob.tryAgain'), () => void begin(ctx, panel, file)),
            backLink(i18n),
          ),
        );
      }
    },
    onLost: () => {
      clearInterval(tick);
      panel.replaceChildren(
        ...message(i18n.t('tileJob.lost.title'), i18n.t('tileJob.lost.body')),
        button(i18n.t('tileJob.lost.action'), () => void begin(ctx, panel, file)),
      );
    },
  });
}

function tileSource(job: JobInfo): string {
  return (job.params as { source: string }).source;
}

/** A heading and a paragraph. */
function message(title: string, body: string): HTMLElement[] {
  return [h.h1({}, title), h.p({ class: 'lead' }, body)];
}

function failure(i18n: I18n, reason: string): HTMLElement[] {
  return message(i18n.t('tileJob.failed.title'), i18n.t('tileJob.failed.body', { reason }));
}

function button(label: string, onClick: () => void, quiet = false): HTMLButtonElement {
  return h.button(
    { class: quiet ? 'button button-quiet' : 'button', type: 'button', on: { click: onClick } },
    label,
  );
}

function backLink(i18n: I18n): HTMLElement {
  return h.a(
    { class: 'button button-quiet', href: toHash({ screen: 'library' }) },
    i18n.t('shell.back'),
  );
}

const BUILT_ON = [
  ['openseadragon', 'https://github.com/openseadragon/openseadragon'],
  ['sharp', 'https://github.com/lovell/sharp'],
  ['libvips', 'https://github.com/libvips/libvips'],
  ['wallpapper', 'https://github.com/mczachurski/wallpapper'],
  ['roman', 'https://science.nasa.gov/mission/roman-space-telescope/first-images/'],
] as const;

function aside(i18n: I18n): HTMLElement {
  return h.aside(
    { class: 'tile-aside', 'aria-labelledby': 'how-title' },
    h.h2({ id: 'how-title' }, i18n.t('tileJob.how.title')),
    h.p({}, i18n.t('tileJob.how.body')),
    h.h2({}, i18n.t('tileJob.builtOn.title')),
    h.ul(
      { class: 'built-on' },
      ...BUILT_ON.map(([key, href]) =>
        h.li(
          {},
          h.a(
            { href, target: '_blank', rel: 'noopener noreferrer' },
            h.span({ class: 'built-on-name' }, i18n.t(`tileJob.builtOn.${key}.name`)),
            h.span({ class: 'built-on-desc' }, i18n.t(`tileJob.builtOn.${key}.description`)),
          ),
        ),
      ),
    ),
    h.p(
      { class: 'disclosure' },
      h.strong({}, i18n.t('tileJob.aiLabel')),
      ' ',
      i18n.t('credits.aiDisclosure'),
    ),
  );
}
