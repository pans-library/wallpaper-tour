/**
 * "Spread times evenly": every frame gets its spread time. When that would replace a time set
 * by hand, a dialog first lists each frame whose time changes (thumbnail, now → after, and
 * whether it was set by hand). After a Spread, an Undo puts the previous times back.
 */
import { spreadChanges } from '../../shared/tour/time.ts';
import type { Frame, Tour } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { TourSession } from '../editor/session.ts';

/** `HH:MM:00` → `HH:MM`, as the page shows times. */
export const shortTime = (time: string) => time.slice(0, 5);

/** The tour with each frame's time set from `times` (by id); a missing entry clears it. */
function withTimes(tour: Tour, times: Map<string, string | undefined>): Tour {
  return {
    ...tour,
    frames: tour.frames.map((f) => {
      if (!times.has(f.id)) return f;
      const t = times.get(f.id);
      const copy: Frame = { ...f };
      if (t === undefined) delete copy.time;
      else copy.time = t;
      return copy;
    }),
  };
}

export interface SpreadControl {
  button: HTMLButtonElement;
  /** "Times spread evenly · Undo", shown after a Spread until the next change. */
  notice: HTMLElement;
}

export function spreadControl(
  i18n: I18n,
  session: TourSession,
  root: HTMLElement,
  /** Draws a frame's thumbnail into the dialog. */
  thumbnail: (frame: Frame, canvas: HTMLCanvasElement) => void,
  signal: AbortSignal,
): SpreadControl {
  const undo = h.button({ class: 'link-button', type: 'button' }, i18n.t('review.spread.undo'));
  const notice = h.span(
    { class: 'review-notice', role: 'status', hidden: true },
    i18n.t('review.spread.done'),
    ' ',
    undo,
  );
  let before: Map<string, string | undefined> | null = null;
  let applying = false;

  const apply = () => {
    const tour = session.tour;
    before = new Map(tour.frames.map((f) => [f.id, f.time]));
    const after = new Map(spreadChanges(tour.frames).map((c) => [c.id, c.to]));
    applying = true;
    session.change((t) => withTimes(t, after));
    applying = false;
    notice.hidden = false;
  };
  undo.addEventListener('click', () => {
    if (!before) return;
    const times = before;
    before = null;
    applying = true;
    session.change((t) => withTimes(t, times));
    applying = false;
    notice.hidden = true;
  });
  // Any other change ends the chance to undo: the times it would restore may no longer fit.
  session.on('change', () => {
    if (applying) return;
    before = null;
    notice.hidden = true;
  });

  const button = h.button(
    {
      class: 'button button-quiet review-spread',
      type: 'button',
      on: {
        click: () => {
          const changes = spreadChanges(session.tour.frames);
          if (changes.some((c) => c.wasSet))
            confirmSpread(i18n, session, root, thumbnail, apply, signal);
          else apply();
        },
      },
    },
    i18n.t('review.spread.button'),
  );
  return { button, notice };
}

function confirmSpread(
  i18n: I18n,
  session: TourSession,
  root: HTMLElement,
  thumbnail: (frame: Frame, canvas: HTMLCanvasElement) => void,
  apply: () => void,
  signal: AbortSignal,
) {
  const frames = session.tour.frames;
  const changes = spreadChanges(frames);
  const changing = changes.filter((c) => c.from !== c.to);
  const kept = changes.length - changing.length;
  const rows = changing.map((c) => {
    const i = frames.findIndex((f) => f.id === c.id);
    const frame = frames[i]!;
    const canvas = h.canvas({ class: 'spread-thumb', 'aria-hidden': 'true' });
    thumbnail(frame, canvas);
    const name = frame.label
      ? i18n.t('editor.filmstrip.namedFrame', { number: i + 1, name: frame.label })
      : i18n.t('editor.frame.number', { number: i + 1 });
    return h.li(
      { class: 'spread-row', 'data-id': c.id },
      canvas,
      h.span({ class: 'spread-name' }, name),
      h.span(
        { class: 'spread-times' },
        i18n.t('review.spread.change', { from: shortTime(c.from), to: shortTime(c.to) }),
      ),
      // A frame without a time already sits at its spread time, so every row that changes is
      // one set by hand.
      h.span({ class: 'spread-by-hand' }, i18n.t('review.spread.byHand')),
    );
  });
  const cancel = h.button(
    { class: 'button button-quiet', type: 'button', on: { click: () => dialog.close() } },
    i18n.t('review.spread.cancel'),
  );
  const confirm = h.button(
    {
      class: 'button',
      type: 'button',
      on: {
        click: () => {
          dialog.close();
          apply();
        },
      },
    },
    i18n.t('review.spread.confirm'),
  );
  const dialog = h.dialog(
    {
      class: 'dialog spread-dialog',
      'aria-labelledby': 'spread-title',
      on: { close: () => dialog.remove() },
    },
    h.h2({ id: 'spread-title' }, i18n.t('review.spread.title')),
    h.p({}, i18n.t('review.spread.body', { count: changing.length })),
    h.ol({ class: 'spread-list' }, ...rows),
    kept > 0 && h.p({ class: 'hint' }, i18n.t('review.spread.kept', { count: kept })),
    h.div({ class: 'dialog-actions' }, cancel, confirm),
  );
  signal.addEventListener('abort', () => dialog.close(), { once: true });
  root.append(dialog);
  dialog.showModal();
  cancel.focus();
}
