/**
 * Screen 5, the review storyboard: every frame as a card with its thumbnail, number or name,
 * coordinates, scale and estimated file size, in tour order. Cards are renamed in place and
 * reordered by dragging, or with Alt and an arrow key.
 *
 * It works from thumbnails alone and never loads OpenSeadragon, so leaving the editor for this
 * page frees the viewer's memory. Changes save the same way as in the editor, and unsaved ones
 * survive a refresh the same way.
 */
import { estimateExport } from '../../shared/estimates.ts';
import { formatBytes } from '../../shared/format.ts';
import { moveFrame } from '../../shared/tour/frames.ts';
import { scaleOf } from '../../shared/tour/rules.ts';
import type { Frame, Tour } from '../../shared/tour/types.ts';
import { api, ApiError, type LibrarySource, type LoadedTour } from '../api.ts';
import type { I18n, ScreenContext, Screens } from '../app.ts';
import { conflictBanner } from '../components/conflict.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';
import { paletteSlot } from '../editor/palette.ts';
import { forgetEdits, keepEdits, readRecovery, startingPoint } from '../editor/recovery.ts';
import { savesSettled, TourSession, type SaveStatus } from '../editor/session.ts';
import { toHash } from '../routes.ts';
import { loadDzi, Thumbnails } from '../thumbnails.ts';

type Ctx = ScreenContext<{ screen: 'review'; slug: string }>;

/** What the review page exposes on `window.wallpaperTour`, for tests and the browser console. */
export interface ReviewHandle {
  session: TourSession;
}

declare global {
  interface WallpaperTourHandles {
    review?: ReviewHandle;
  }
}

/**
 * Thumbnails are drawn this wide, in CSS pixels, and scaled to the card. Cards are 260 px and
 * up; at 2560 px wide they stay under about 420 px.
 */
export const CARD_THUMB_WIDTH = 420;

const MIME = 'text/plain';
const MOVE: DataTransfer['effectAllowed'] = 'move';

interface Card {
  item: HTMLLIElement;
  handle: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  number: HTMLSpanElement;
  name: HTMLInputElement;
  position: HTMLSpanElement;
  scale: HTMLSpanElement;
  size: HTMLSpanElement;
  /** What was last drawn, so an unchanged frame isn't drawn again. */
  drawn: string;
}

export const review: Screens['review'] = async (ctx) => {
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

  const start = startingPoint(loaded, readRecovery(route.slug));
  const session = new TourSession(start.loaded);
  if (start.edits) {
    const edits = start.edits;
    session.change(() => edits);
  }
  keepEdits(route.slug, session, signal);

  const title = h.h1({ class: 'review-title' });
  const credit = h.span({ class: 'review-credit' });
  const status = h.span({ class: 'save-status', role: 'status' });
  const estimate = h.span({ class: 'review-estimate' });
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
  root.append(
    h.div(
      { class: 'review' },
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
        h.a(
          { class: 'button review-export', href: toHash({ screen: 'export', slug: route.slug }) },
          i18n.t('review.export.stills'),
        ),
      ),
      h.div({ class: 'review-tools' }, estimate),
      h.main({ class: 'review-main' }, count, empty, list),
      // Loading the saved file means opening the page again without this tab's stored edits.
      conflictBanner(i18n, session, () => {
        forgetEdits(route.slug);
        ctx.go(route, { replace: true });
      }),
    ),
  );

  const cards = storyboard(i18n, session, list, signal);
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
      : '';
    credit.hidden = !tour.source.credit;
    const n = tour.frames.length;
    estimate.textContent = i18n.t('review.estimate.stills', {
      size: formatBytes(estimateExport(tour.output, n), i18n.language),
    });
    count.textContent = i18n.t('review.count', { count: n });
    count.hidden = n === 0;
    empty.hidden = n > 0;
  };
  const renderStatus = (s: SaveStatus) => {
    status.dataset.status = s;
    status.textContent = i18n.t(`editor.save.${s}`);
  };
  session.on('change', render);
  session.on('status', renderStatus);
  render(session.tour);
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
};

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
    const position = h.span({ class: 'card-position' });
    const scale = h.span({ class: 'card-scale' });
    const size = h.span({ class: 'card-size' });
    const item = h.li(
      { class: 'card', 'data-id': id },
      handle,
      h.div({ class: 'card-body' }, name, h.p({ class: 'card-meta' }, position, scale, size)),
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
    const card: Card = { item, handle, canvas, number, name, position, scale, size, drawn: '' };
    cards.set(id, card);
    return card;
  }

  function render() {
    const { frames, output } = session.tour;
    for (const id of cards.keys()) if (!frames.some((f) => f.id === id)) cards.delete(id);
    const frameSize = formatBytes(estimateExport(output, 1), i18n.language);
    const thumbHeight = Math.round((CARD_THUMB_WIDTH * output.height) / output.width);
    list.replaceChildren(
      ...frames.map((frame, i) => {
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
    useThumbnails(t: Thumbnails) {
      thumbnails = t;
      render();
    },
  };
}

/** The frame with its name set, or cleared when `label` is empty. */
function named(frame: Frame, label: string): Frame {
  const copy: Frame = { ...frame, label };
  if (!label) delete copy.label;
  return copy;
}

/** Whether a drop at the pointer goes after `item` rather than before it. */
function after(item: HTMLElement, e: DragEvent): boolean {
  const box = item.getBoundingClientRect();
  return e.clientX > box.left + box.width / 2;
}

/** A page in place of the storyboard, when it can't open. */
function problem({ root, i18n }: Ctx, title: string, body: string) {
  root.append(
    topbar(i18n, { back: true }),
    h.main(
      { class: 'page' },
      h.h1({}, title),
      h.p({ class: 'lead' }, body),
      h.div(
        { class: 'actions' },
        h.a({ class: 'button button-quiet', href: '#/' }, i18n.t('shell.back')),
      ),
    ),
  );
}
