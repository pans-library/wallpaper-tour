/**
 * Screen 5, the review storyboard: every frame as a card with its thumbnail, number or name,
 * coordinates, scale and estimated file size, in tour order. Cards are renamed in place and
 * reordered by dragging, or with Alt and an arrow key.
 *
 * "Stills only" is the default view. "Dynamic wallpaper" adds each frame's time, the primary
 * frame (the still macOS shows before the schedule takes over) and "Spread times evenly".
 *
 * It works from thumbnails alone and never loads OpenSeadragon, so leaving the editor for this
 * page frees the viewer's memory. Changes save the same way as in the editor, and unsaved ones
 * survive a refresh the same way.
 */
import { estimateExport, estimateHeic } from '../../shared/estimates.ts';
import { formatBytes } from '../../shared/format.ts';
import { moveFrame, primaryFrame } from '../../shared/tour/frames.ts';
import { scaleOf } from '../../shared/tour/rules.ts';
import { parseTime, spreadTimes } from '../../shared/tour/time.ts';
import type { Frame, Tour } from '../../shared/tour/types.ts';
import { api, type LibrarySource, type LoadedTour } from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { conflictBanner } from '../components/conflict.ts';
import { tourProblem } from '../components/problem.ts';
import { h } from '../dom.ts';
import { paletteSlot } from '../editor/palette.ts';
import { forgetEdits, keepEdits, readRecovery, startingPoint } from '../editor/recovery.ts';
import { savesSettled, TourSession, type SaveStatus } from '../editor/session.ts';
import { exportDialog } from '../review/export-dialog.ts';
import { guidance, guidanceNotes } from '../review/notes.ts';
import { creditDialog } from '../review/credit.ts';
import { DYNAMIC, readMode, STILLS, writeMode, type ReviewMode } from '../review/mode.ts';
import { shortTime, spreadControl } from '../review/spread.ts';
import { toHash } from '../routes.ts';
import { loadDzi, Thumbnails } from '../thumbnails.ts';

type Ctx = ScreenContext<{ screen: 'review' | 'export'; slug: string }>;

/** What the review page exposes on `window.wallpaperTour`, for tests and the browser console. */
export interface ReviewHandle {
  session: TourSession;
}

declare global {
  interface WallpaperTourHandles {
    review?: ReviewHandle;
  }
}

/** Thumbnails in the Spread dialog, in CSS pixels. */
const ROW_THUMB_WIDTH = 64;

/**
 * Thumbnails are drawn this wide, in CSS pixels, and scaled to the card. Cards are 260 px and
 * up; at 2560 px wide they stay under about 420 px.
 */
export const CARD_THUMB_WIDTH = 420;

const MIME = 'text/plain';
/** Radio groups: one primary frame per tour, one view at a time. */
const PRIMARY_GROUP = 'primary';
const MODE_GROUP = 'review-mode';
const MOVE: DataTransfer['effectAllowed'] = 'move';

interface Card {
  item: HTMLLIElement;
  handle: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  number: HTMLSpanElement;
  name: HTMLInputElement;
  time: HTMLInputElement;
  primary: HTMLInputElement;
  position: HTMLSpanElement;
  scale: HTMLSpanElement;
  size: HTMLSpanElement;
  /** What was last drawn, so an unchanged frame isn't drawn again. */
  drawn: string;
}

export const review: Screens['review'] = (ctx) => reviewPage(ctx);

/**
 * The storyboard, and on the export route (screen 6) the export dialog over it. Closing the
 * dialog goes back to the storyboard's own address.
 */
export async function reviewPage(ctx: Ctx): Promise<void> {
  const { root, i18n, signal, route } = ctx;

  // The editor sends its last changes as it closes; load the tour once they're in.
  await savesSettled();
  if (signal.aborted) return;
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
    return tourProblem(ctx, route.slug, err);
  }
  if (signal.aborted) return;

  const start = startingPoint(loaded, readRecovery(route.slug));
  const session = new TourSession(start.loaded, signal);
  if (start.edits) {
    const edits = start.edits;
    session.change(() => edits);
  }
  keepEdits(route.slug, session, signal);

  const title = h.h1({ class: 'review-title' });
  const credit = h.button({
    class: 'link-button review-credit',
    type: 'button',
    on: { click: () => creditDialog({ i18n, session, root: page, signal }) },
  });
  const status = h.span({ class: 'save-status', role: 'status' });
  const estimate = h.span({ class: 'review-estimate' });
  let mode: ReviewMode = readMode(route.slug);
  const exportLink = h.a({
    class: 'button review-export',
    href: toHash({ screen: 'export', slug: route.slug }),
  });
  const modes = modeSwitch(i18n, mode, (next) => {
    mode = next;
    writeMode(route.slug, mode);
    showMode();
  });
  const count = h.p({ class: 'review-count' });
  const list = h.ol({ class: 'cards', 'aria-label': i18n.t('review.cards') });
  const empty = h.div(
    { class: 'review-empty', hidden: true },
    h.p({}, i18n.t('review.empty')),
    h.a(
      { class: 'button', href: toHash({ screen: 'editor', slug: route.slug }) },
      i18n.t('review.backToEditor'),
    ),
  );
  const notes = guidanceNotes(i18n, route.slug);
  const page = h.div({ class: 'review' });
  const cards = storyboard(i18n, session, list, signal);
  const spread = spreadControl(i18n, session, page, cards.drawSmall, signal);
  root.append(page);
  page.append(
    h.header(
      { class: 'review-bar' },
      h.div(
        { class: 'review-heading' },
        h.a(
          { class: 'back-link', href: toHash({ screen: 'editor', slug: route.slug }) },
          i18n.t('review.backToEditor'),
        ),
        title,
        credit,
        status,
      ),
      h.div(
        { class: 'review-bar-end' },
        h.span({ class: 'review-needs dynamic-only' }, i18n.t('review.needsMac')),
        exportLink,
      ),
    ),
    h.div(
      { class: 'review-tools' },
      modes,
      h.span({ class: 'dynamic-only' }, spread.button),
      spread.notice,
      estimate,
    ),
    h.main({ class: 'review-main' }, notes.element, count, empty, list),
    // Loading the saved file means opening the page again without this tab's stored edits.
    conflictBanner(i18n, session, () => {
      forgetEdits(route.slug);
      ctx.go(route, { replace: true });
    }),
  );

  // Thumbnails need the tile cache; without one the cards still work, just without pictures.
  if (source?.cache?.dzi && source.cache.status !== 'source-changed') {
    void loadDzi(source.cache.dzi, signal)
      .then((grid) => grid && cards.useThumbnails(new Thumbnails(grid, signal)))
      .catch(() => {});
  }

  const render = (tour: Tour) => {
    title.textContent = i18n.t('review.title', { name: tour.name });
    credit.textContent = tour.source.credit
      ? i18n.t('review.credit', { credit: tour.source.credit })
      : i18n.t('review.addCredit');
    credit.classList.toggle('missing', !tour.source.credit);
    credit.title = tour.source.credit ? i18n.t('review.editCredit') : '';
    const n = tour.frames.length;
    const frames = formatBytes(estimateExport(tour.output, n), i18n.language);
    estimate.textContent =
      mode === DYNAMIC
        ? i18n.t('review.estimate.dynamic', {
            frames,
            heic: formatBytes(estimateHeic(n), i18n.language),
          })
        : i18n.t('review.estimate.stills', { size: frames });
    const issues = guidance(tour, mode === DYNAMIC);
    notes.render(issues);
    cards.markSameHour(
      new Set(issues.filter((i) => i.code === 'sameHour').flatMap((i) => i.frameIds ?? [])),
    );
    count.textContent = i18n.t('review.count', { count: n });
    count.hidden = n === 0;
    empty.hidden = n > 0;
  };
  const renderStatus = (s: SaveStatus) => {
    status.dataset.status = s;
    status.textContent = i18n.t(`editor.save.${s}`);
  };
  function showMode() {
    page.dataset.mode = mode;
    exportLink.textContent = i18n.t(
      mode === DYNAMIC ? 'review.export.dynamic' : 'review.export.stills',
    );
    render(session.tour);
  }
  session.on('change', render);
  session.on('status', renderStatus);
  showMode();
  renderStatus(session.status);

  window.wallpaperTour = { ...window.wallpaperTour, review: { session } };
  addEventListener('pagehide', () => void session.flush(), { signal });
  signal.addEventListener(
    'abort',
    () => {
      void session.flush();
      if (window.wallpaperTour?.review?.session === session) delete window.wallpaperTour.review;
    },
    { once: true },
  );

  if (route.screen === 'export') {
    exportDialog({
      i18n,
      slug: route.slug,
      session,
      mode,
      root: page,
      signal,
      onClose: () => ctx.go({ screen: 'review', slug: route.slug }, { replace: true }),
    });
  }
}

/** The cards, kept one per frame id so a name being typed survives a redraw. */
function storyboard(i18n: I18n, session: TourSession, list: HTMLOListElement, signal: AbortSignal) {
  const cards = new Map<string, Card>();
  let thumbnails: Thumbnails | null = null;
  let dragged: string | null = null;
  const numbers = new Intl.NumberFormat(i18n.language);
  const scales = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });

  const move = (id: string, to: number) =>
    session.change((tour) => ({ ...tour, frames: moveFrame(tour.frames, id, to) }));

  const clearMarks = () => {
    for (const { item } of cards.values()) item.classList.remove('drop-before', 'drop-after');
  };

  function cardFor(id: string): Card {
    const existing = cards.get(id);
    if (existing) return existing;
    const canvas = h.canvas({ class: 'card-image', 'aria-hidden': 'true' });
    const number = h.span({ class: 'card-number', 'aria-hidden': 'true' });
    const handle = h.button(
      {
        class: 'card-thumb',
        type: 'button',
        title: i18n.t('review.card.reorderHint'),
        on: {
          keydown: (e: KeyboardEvent) => {
            if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            const from = session.tour.frames.findIndex((f) => f.id === id);
            const to = from + (e.key === 'ArrowLeft' ? -1 : 1);
            if (to < 0 || to >= session.tour.frames.length) return;
            move(id, to);
            handle.focus();
          },
          dragstart: (e: DragEvent) => {
            dragged = id;
            e.dataTransfer?.setData(MIME, id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = MOVE;
            item.classList.add('dragging');
          },
          dragend: () => {
            dragged = null;
            item.classList.remove('dragging');
            clearMarks();
          },
        },
      },
      canvas,
      number,
    );
    handle.draggable = true;
    const name = h.input({ class: 'card-name', type: 'text', maxlength: 200 });
    name.addEventListener('change', () => {
      const label = name.value.trim();
      session.change((tour) => ({
        ...tour,
        frames: tour.frames.map((f) => (f.id === id ? named(f, label) : f)),
      }));
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') name.blur();
      else if (e.key === 'Escape') {
        name.value = session.tour.frames.find((f) => f.id === id)?.label ?? '';
        name.blur();
      }
    });
    const time = h.input({ class: 'card-time', type: 'text', inputmode: 'numeric', maxlength: 8 });
    time.addEventListener('change', () => {
      const text = time.value.trim();
      const parsed = text ? parseTime(text) : null;
      if (text && !parsed) {
        time.setAttribute('aria-invalid', 'true');
        time.title = i18n.t('review.card.timeInvalid');
        return;
      }
      time.removeAttribute('aria-invalid');
      time.title = '';
      session.change((tour) => ({
        ...tour,
        frames: tour.frames.map((f) => (f.id === id ? timed(f, parsed) : f)),
      }));
    });
    time.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') time.blur();
      else if (e.key === 'Escape') {
        const t = session.tour.frames.find((f) => f.id === id)?.time;
        time.value = t ? shortTime(t) : '';
        time.removeAttribute('aria-invalid');
        time.title = '';
        time.blur();
      }
    });
    const primary = h.input({ type: 'radio', name: PRIMARY_GROUP, value: id });
    primary.addEventListener('change', () => {
      if (!primary.checked) return;
      session.change((tour) => ({
        ...tour,
        frames: tour.frames.map((f) => withPrimary(f, f.id === id)),
      }));
    });
    const position = h.span({ class: 'card-position' });
    const scale = h.span({ class: 'card-scale' });
    const size = h.span({ class: 'card-size' });
    const item = h.li(
      { class: 'card', 'data-id': id },
      handle,
      h.div(
        { class: 'card-body' },
        name,
        h.div(
          { class: 'card-timing dynamic-only' },
          h.label({ class: 'card-time-label' }, h.span({}, i18n.t('review.card.time')), time),
          h.label({ class: 'card-primary' }, primary, i18n.t('review.card.primary')),
        ),
        h.p({ class: 'card-meta' }, position, scale, size),
      ),
    );
    item.addEventListener('dragover', (e) => {
      if (!dragged || dragged === id) return;
      e.preventDefault();
      clearMarks();
      item.classList.add(after(item, e) ? 'drop-after' : 'drop-before');
    });
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      const moving = dragged ?? e.dataTransfer?.getData(MIME);
      clearMarks();
      if (!moving || moving === id) return;
      const rest = session.tour.frames.filter((f) => f.id !== moving);
      move(moving, rest.findIndex((f) => f.id === id) + (after(item, e) ? 1 : 0));
    });
    const card: Card = {
      item,
      handle,
      canvas,
      number,
      name,
      time,
      primary,
      position,
      scale,
      size,
      drawn: '',
    };
    cards.set(id, card);
    return card;
  }

  function render() {
    const { frames, output } = session.tour;
    for (const id of cards.keys()) if (!frames.some((f) => f.id === id)) cards.delete(id);
    const frameSize = formatBytes(estimateExport(output, 1), i18n.language);
    const thumbHeight = Math.round((CARD_THUMB_WIDTH * output.height) / output.width);
    const spread = spreadTimes(frames.length);
    const primary = primaryFrame(frames);
    arrange(
      list,
      frames.map((frame, i) => {
        const card = cardFor(frame.id);
        const n = i + 1;
        const frameName = frame.label
          ? i18n.t('editor.filmstrip.namedFrame', { number: n, name: frame.label })
          : i18n.t('editor.frame.number', { number: n });
        card.item.setAttribute('style', `--frame: var(--frame-${paletteSlot(i)})`);
        card.handle.setAttribute('aria-label', i18n.t('review.card.reorder', { name: frameName }));
        card.number.textContent = String(n);
        card.handle.style.aspectRatio = `${output.width} / ${output.height}`;
        card.name.setAttribute('aria-label', i18n.t('review.card.nameLabel', { number: n }));
        card.name.placeholder = i18n.t('editor.frame.number', { number: n });
        if (document.activeElement !== card.name) card.name.value = frame.label ?? '';
        card.time.setAttribute('aria-label', i18n.t('review.card.timeLabel', { number: n }));
        card.time.placeholder = shortTime(spread[i]!);
        if (document.activeElement !== card.time && !card.time.hasAttribute('aria-invalid')) {
          card.time.value = frame.time ? shortTime(frame.time) : '';
        }
        card.primary.checked = frame === primary;
        card.primary.setAttribute('aria-label', i18n.t('review.card.primaryLabel', { number: n }));
        card.position.textContent = i18n.t('review.card.position', {
          x: numbers.format(frame.rect.x),
          y: numbers.format(frame.rect.y),
        });
        const s = scaleOf(frame.rect, output);
        const enlarged = s < 1;
        card.scale.textContent = i18n.t(enlarged ? 'review.card.enlarged' : 'review.card.scale', {
          scale: scales.format(s),
        });
        card.scale.classList.toggle('warn', enlarged);
        card.scale.title = enlarged ? i18n.t('tour.issue.enlarged', { scale: s.toFixed(2) }) : '';
        card.size.textContent = i18n.t('review.card.size', { size: frameSize });
        const key = `${frame.rect.x},${frame.rect.y},${frame.rect.w},${thumbHeight}`;
        if (thumbnails && card.drawn !== key) {
          card.drawn = key;
          void thumbnails.draw(card.canvas, frame.rect, CARD_THUMB_WIDTH, thumbHeight);
        }
        return card.item;
      }),
    );
  }

  session.on('change', render);
  render();
  signal.addEventListener('abort', () => cards.clear(), { once: true });
  return {
    /** Marks the time fields of frames that share an hour with another frame. */
    markSameHour(ids: Set<string>) {
      for (const [id, card] of cards) {
        const shared = ids.has(id);
        card.time.classList.toggle('warn', shared);
        if (!card.time.hasAttribute('aria-invalid')) {
          card.time.title = shared ? i18n.t('review.card.sameHour') : '';
        }
      }
    },
    useThumbnails(t: Thumbnails) {
      thumbnails = t;
      render();
    },
    /** A small thumbnail of `frame`, for a list row. */
    drawSmall(frame: Frame, canvas: HTMLCanvasElement) {
      const { output } = session.tour;
      const height = Math.round((ROW_THUMB_WIDTH * output.height) / output.width);
      canvas.style.width = `${ROW_THUMB_WIDTH}px`;
      canvas.style.height = `${height}px`;
      void thumbnails?.draw(canvas, frame.rect, ROW_THUMB_WIDTH, height);
    },
  };
}

/**
 * Makes `items` the children of `list`, in that order, moving the others around the one that
 * has focus. An element taken out of the page loses focus even if it goes straight back in, and
 * Safari and Firefox then drop what was typed into it without a `change` event.
 */
function arrange(list: HTMLElement, items: HTMLElement[]) {
  for (const child of [...list.children]) {
    if (!items.includes(child as HTMLElement)) child.remove();
  }
  const focused = items.findIndex((item) => item.contains(document.activeElement));
  const fixed = Math.max(0, focused);
  const start = items[fixed];
  if (!start) return;
  if (start.parentElement !== list) list.prepend(start);
  for (let i = fixed - 1; i >= 0; i--) {
    const next = items[i + 1]!;
    if (next.previousElementSibling !== items[i]) next.before(items[i]!);
  }
  for (let i = fixed + 1; i < items.length; i++) {
    const previous = items[i - 1]!;
    if (previous.nextElementSibling !== items[i]) previous.after(items[i]!);
  }
}

/** The frame with its name set, or cleared when `label` is empty. */
function named(frame: Frame, label: string): Frame {
  const copy: Frame = { ...frame, label };
  if (!label) delete copy.label;
  return copy;
}

/** The frame with its time set, or cleared (back to its spread time) when `time` is null. */
function timed(frame: Frame, time: string | null): Frame {
  const copy: Frame = { ...frame };
  if (time) copy.time = time;
  else delete copy.time;
  return copy;
}

/** The frame marked as the primary one, or not; `isPrimary` is left out rather than false. */
function withPrimary(frame: Frame, primary: boolean): Frame {
  if (primary) return { ...frame, isPrimary: true };
  if (frame.isPrimary === undefined) return frame;
  const copy: Frame = { ...frame };
  delete copy.isPrimary;
  return copy;
}

/** "Stills only" or "Dynamic wallpaper", as a pair of radios styled as one switch. */
function modeSwitch(i18n: I18n, mode: ReviewMode, pick: (mode: ReviewMode) => void) {
  const option = (value: ReviewMode, label: string) => {
    const input = h.input({ type: 'radio', name: MODE_GROUP, value });
    input.checked = value === mode;
    input.addEventListener('change', () => input.checked && pick(value));
    return h.label({ class: 'segment' }, input, h.span({}, label));
  };
  return h.fieldset(
    { class: 'segmented' },
    h.legend({ class: 'visually-hidden' }, i18n.t('review.mode.label')),
    option(STILLS, i18n.t('review.mode.stills')),
    option(DYNAMIC, i18n.t('review.mode.dynamic')),
  );
}

/** Whether a drop at the pointer goes after `item` rather than before it. */
function after(item: HTMLElement, e: DragEvent): boolean {
  const box = item.getBoundingClientRect();
  return e.clientX > box.left + box.width / 2;
}
