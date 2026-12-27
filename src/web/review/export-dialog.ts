/**
 * Screen 6, export as a dialog over review (6B): the frame format, the estimated size against
 * the free space, and "Record fingerprints". "Start export" runs the export job and shows its
 * progress here, then a finished state with "Show export folder". A dynamic wallpaper has one more
 * step, outside the app: the finished state gives the command that builds the HEIC.
 *
 * The dialog is modal, so review stays behind it and can't be edited while the job reads
 * tour.json. Before anything starts, the page's last changes are saved, and the tour is checked
 * on the server: errors that block export (no frames, no primary frame, a frame off the image,
 * a missing or changed source) are listed instead of the Start button. A tour without an image
 * credit gets a warning and a way to add one, but can still be exported.
 */
import { smoothEta, type EtaState } from '../../shared/eta.ts';
import { estimateExport } from '../../shared/estimates.ts';
import { formatBytes, formatDuration } from '../../shared/format.ts';
import { heicCommand } from '../../shared/heic-command.ts';
import type { JobInfo } from '../../shared/jobs.ts';
import type { Tour, TourIssue } from '../../shared/tour/types.ts';
import { api, ApiError, type JobList, type LoadedTour, type WorkspaceInfo } from '../api.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { TourSession } from '../editor/session.ts';
import { followJob } from '../job-stream.ts';
import { creditDialog } from './credit.ts';
import { DYNAMIC, type ReviewMode } from './mode.ts';

/** What the export job returns (src/jobs/export.ts), as far as the dialog reads it. */
interface ExportJobResult {
  manifest?: { frames?: unknown[]; build?: { bytes?: number } };
  tourUpdated?: boolean;
}

export interface ExportDialogOptions {
  i18n: I18n;
  slug: string;
  session: TourSession;
  mode: ReviewMode;
  /** Where the dialog goes in the page. */
  root: HTMLElement;
  signal: AbortSignal;
  /** The dialog closed: go back to review. */
  onClose(): void;
}

type Stage = 'checking' | 'ready' | 'running' | 'done' | 'failed';
const CHECKING: Stage = 'checking';
const READY: Stage = 'ready';
const RUNNING: Stage = 'running';
const DONE: Stage = 'done';
const FAILED: Stage = 'failed';

export function exportDialog(options: ExportDialogOptions): HTMLDialogElement {
  const { i18n, slug, session, mode, root, signal, onClose } = options;
  const locale = i18n.language;
  const t = i18n.t.bind(i18n);
  const folder = `exports/${slug}/`;

  const title = h.h2(
    { id: 'export-title' },
    t(mode === DYNAMIC ? 'review.export.dynamic' : 'review.export.stills'),
  );
  const summary = h.span({ class: 'export-summary' });
  const size = h.dd({});
  const space = h.p({ class: 'export-space', hidden: true });
  const noCredit = h.div(
    { class: 'export-no-credit', hidden: true },
    h.p({}, t('export.dialog.noCredit')),
    h.button(
      {
        class: 'link-button',
        type: 'button',
        // Checking again saves the credit first, so the export job reads it from tour.json.
        on: {
          click: () => creditDialog({ i18n, session, root, signal, onSaved: () => void check() }),
        },
      },
      t('review.addCredit'),
    ),
  );
  const blockers = h.ul({ class: 'export-blockers', hidden: true });
  const fingerprints = h.input({ type: 'checkbox' });
  const bar = h.progress({ class: 'progress', max: 1, value: 0 });
  const step = h.span({});
  const eta = h.span({});
  const running = h.div(
    { class: 'export-progress', hidden: true },
    bar,
    h.div({ class: 'progress-row' }, step, eta),
  );
  const doneTitle = h.p({ class: 'export-done-title' });
  const doneDetail = h.p({ class: 'export-done-detail' });
  const command = h.code({ class: 'export-command', tabindex: '0' });
  const copy = h.button(
    {
      class: 'button button-quiet',
      type: 'button',
      'aria-live': 'polite',
      on: { click: () => void copyCommand() },
    },
    t('export.dialog.copyCommand'),
  );
  const next = h.div(
    { class: 'export-next', hidden: mode !== DYNAMIC },
    h.p({}, t('export.dialog.buildHeic')),
    command,
    copy,
  );
  const done = h.div({ class: 'export-done', hidden: true }, doneTitle, doneDetail, next);
  const error = h.p({ class: 'error', role: 'alert', hidden: true });
  const actions = h.div({ class: 'dialog-actions' });

  const dialog = h.dialog(
    { class: 'dialog export-dialog', 'aria-labelledby': 'export-title' },
    h.div({ class: 'export-head' }, title, summary),
    h.dl(
      { class: 'export-facts' },
      h.div({}, h.dt({}, t('export.dialog.format')), h.dd({}, t('export.dialog.png'))),
      h.div({}, h.dt({}, t('export.dialog.size')), size),
    ),
    space,
    noCredit,
    blockers,
    h.label(
      { class: 'export-fingerprints' },
      fingerprints,
      h.span(
        {},
        h.strong({}, t('export.dialog.fingerprints')),
        ' ',
        h.span({ class: 'hint' }, t('export.dialog.fingerprintsHint')),
      ),
    ),
    running,
    done,
    error,
    actions,
  );

  let stage: Stage = CHECKING;
  let job: JobInfo | null = null;
  let smoothed: EtaState | null = null;
  let tour: Tour = session.tour;
  let free: number | null = null;
  let closing = false;
  /** Errors on the server's side of the tour stop the export from starting. */
  let blocked = false;

  const button = (label: string, onClick: () => void, quiet = false) =>
    h.button(
      { class: quiet ? 'button button-quiet' : 'button', type: 'button', on: { click: onClick } },
      label,
    );
  const close = () => {
    if (closing) return;
    closing = true;
    dialog.close();
    onClose();
  };

  // Esc closes like Cancel, except while the job runs: then only "Cancel export" stops it.
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (stage !== RUNNING) close();
  });
  signal.addEventListener('abort', () => dialog.open && dialog.close(), { once: true });

  function show(next: Stage) {
    stage = next;
    fingerprints.disabled = next !== READY;
    running.hidden = next !== RUNNING;
    done.hidden = next !== DONE;
    noCredit.hidden = next !== READY || Boolean(tour.source.credit);
    if (next !== FAILED) error.hidden = true;
    const start = button(t('export.dialog.start'), () => void startExport());
    start.disabled = next !== READY || blocked;
    if (next === CHECKING || next === READY) {
      actions.replaceChildren(button(t('export.dialog.cancel'), close, true), start);
    } else if (next === RUNNING) {
      actions.replaceChildren(
        button(t('export.dialog.cancelExport'), () => void cancelExport(), true),
      );
    } else if (next === DONE) {
      actions.replaceChildren(
        button(t('export.dialog.done'), close, true),
        button(t('export.dialog.showFolder'), () => void showFolder()),
      );
    } else {
      actions.replaceChildren(
        button(t('export.dialog.close'), close, true),
        button(t('export.dialog.tryAgain'), () => void check()),
      );
    }
  }

  function fail(message: string) {
    error.textContent = message;
    error.hidden = false;
    show(FAILED);
  }

  /** Fills in the frame count, size and space for the tour as it is now. */
  function describe() {
    const n = tour.frames.length;
    summary.textContent = t('export.dialog.summary', {
      count: n,
      width: tour.output.width,
      height: tour.output.height,
    });
    const bytes = estimateExport(tour.output, n);
    size.textContent =
      free === null
        ? formatBytes(bytes, locale)
        : t('export.dialog.sizeOfFree', {
            size: formatBytes(bytes, locale),
            free: formatBytes(free, locale),
          });
    space.textContent = t('export.dialog.noSpace');
    space.hidden = free === null || bytes <= free;
  }

  /** Saves what's waiting, then asks the server what would block the export. */
  async function check() {
    show(CHECKING);
    blockers.hidden = true;
    await session.flush();
    if (signal.aborted) return;
    if (session.status !== 'saved') return fail(t('export.dialog.unsaved'));
    let loaded: LoadedTour;
    try {
      const [l, w, jobs] = await Promise.all([
        api<LoadedTour>(`/api/tours/${slug}`, { signal }),
        api<WorkspaceInfo>('/api/workspace', { signal }),
        api<JobList>('/api/jobs', { signal }),
      ]);
      loaded = l;
      free = w.freeBytes;
      command.textContent = heicCommand(w.path, slug);
      // An export of this tour already running (a reload mid-export): follow it.
      const r = jobs.running;
      if (r && r.kind === 'export' && (r.params as { tour?: string }).tour === slug) {
        tour = loaded.tour;
        describe();
        fingerprints.checked = (r.params as { fingerprints?: boolean }).fingerprints === true;
        return follow(r);
      }
    } catch (err) {
      if (signal.aborted) return;
      return fail(t('export.dialog.checkFailed', { message: (err as Error).message }));
    }
    tour = loaded.tour;
    describe();
    const problems = blockingProblems(loaded);
    blockers.replaceChildren(...problems);
    blockers.hidden = problems.length === 0;
    blocked = problems.length > 0;
    show(READY);
  }

  function blockingProblems(loaded: LoadedTour): HTMLElement[] {
    const items: HTMLElement[] = [];
    const errors = loaded.issues.filter((i) => i.severity === 'error');
    for (const issue of errors) {
      items.push(h.li({ 'data-code': issue.code }, issueText(i18n, issue)));
    }
    const { status } = loaded.source;
    if (status !== 'ok') {
      items.push(
        h.li(
          { 'data-code': `source-${status}` },
          t(status === 'missing' ? 'export.dialog.sourceMissing' : 'export.dialog.sourceChanged', {
            path: loaded.tour.source.path,
          }),
        ),
      );
    }
    return items;
  }

  async function startExport() {
    if (stage !== READY || blocked) return;
    show(RUNNING);
    smoothed = null;
    renderProgress(null);
    try {
      const started = await api<JobInfo>('/api/jobs', {
        body: { kind: 'export', tour: slug, fingerprints: fingerprints.checked },
        signal,
      });
      follow(started);
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError && err.status === 409) return fail(t('export.dialog.busy'));
      fail(t('export.dialog.startFailed', { message: (err as Error).message }));
    }
  }

  function follow(info: JobInfo) {
    job = info;
    show(RUNNING);
    renderProgress(info);
    followJob(info.id, {
      signal,
      onUpdate: (update) => {
        job = update;
        if (update.state === 'running') return renderProgress(update);
        if (update.state === 'done') return finished(update);
        if (update.state === 'cancelled') return void check();
        fail(jobErrorText(i18n, update));
      },
      onLost: () => fail(t('export.dialog.lost')),
    });
  }

  function renderProgress(info: JobInfo | null) {
    const p = info?.progress ?? null;
    const hashing = fingerprints.checked ? 1 : 0;
    const frames = tour.frames.length;
    const total = p?.total ?? frames + hashing;
    const doneSteps = p?.done ?? 0;
    bar.value = total > 0 ? doneSteps / total : 0;
    const written = Math.max(0, doneSteps - hashing);
    step.textContent =
      hashing && doneSteps === 0
        ? t('export.dialog.hashing', { folder })
        : t('export.dialog.frame', {
            number: Math.min(frames, written + 1),
            count: frames,
            folder,
          });
    // Crops run deepest first, so the first estimates swing; wait for a frame to be written.
    smoothed = written > 0 ? smoothEta(smoothed, p?.etaSeconds ?? null, Date.now()) : null;
    eta.textContent = smoothed
      ? t('export.dialog.eta', { time: formatDuration(Math.ceil(smoothed.seconds), locale) })
      : t('export.dialog.etaUnknown');
  }

  function finished(info: JobInfo) {
    const result = (info.result ?? {}) as ExportJobResult;
    const count = result.manifest?.frames?.length ?? tour.frames.length;
    const bytes = result.manifest?.build?.bytes;
    doneTitle.textContent = t('export.dialog.exported', { count });
    doneDetail.textContent =
      bytes === undefined
        ? t('export.dialog.exportedWhereNoSize', { folder })
        : t('export.dialog.exportedWhere', { folder, size: formatBytes(bytes, locale) });
    if (fingerprints.checked && result.tourUpdated === false) {
      doneDetail.append(h.br({}), t('export.dialog.fingerprintsNotSaved'));
    }
    copy.textContent = t('export.dialog.copyCommand');
    show(DONE);
  }

  async function cancelExport() {
    if (!job) return;
    try {
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE', signal });
    } catch {
      // Finished or failed in the meantime: the stream says which.
    }
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command.textContent ?? '');
      copy.textContent = t('export.dialog.copied');
    } catch {
      // The browser refused: select the command, ready for the user to copy.
      window.getSelection()?.selectAllChildren(command);
    }
  }

  async function showFolder() {
    try {
      await api(`/api/exports/${slug}/reveal`, { method: 'POST', signal });
    } catch (err) {
      if (signal.aborted) return;
      error.textContent =
        err instanceof ApiError && err.status === 501
          ? t('export.dialog.revealUnsupported', { folder })
          : t('export.dialog.revealFailed', { folder });
      error.hidden = false;
    }
  }

  // Example tours record their source's hash, and their exports always record fingerprints.
  fingerprints.checked = session.tour.source.sha256 !== undefined;
  describe();
  root.append(dialog);
  dialog.showModal();
  void check();
  return dialog;
}

/** A tour issue as the user reads it. */
function issueText(i18n: I18n, issue: TourIssue): string {
  return i18n.t(`tour.issue.${issue.code}`, issue.params ?? {});
}

/** Why the export job didn't finish, in words. */
function jobErrorText(i18n: I18n, job: JobInfo): string {
  const e = job.error;
  if (!e) return i18n.t('export.dialog.failed', { message: '' });
  if (e.code === 'blocked' && e.issues?.length) {
    return e.issues.map((i) => issueText(i18n, i as TourIssue)).join(' ');
  }
  // Codes the export job reports for a source it can't use have their own message.
  const key = `export.dialog.jobError.${e.code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('export.dialog.failed', { message: e.message });
}
