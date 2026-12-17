/**
 * "Present": the tour as a slideshow over the whole window, each frame shown in turn and
 * crossfading into the next, in tour order, the way a dynamic wallpaper dissolves between
 * stills. Where neighbouring frames overlap, the fade shows the ghosting a real wallpaper would.
 *
 * Frames are drawn from the tile cache at the window's size (see thumbnails.ts), so presenting
 * never reads the source image. ← and → step, Space pauses, Esc closes. With reduced motion
 * asked for, frames change without a fade.
 */
import { resolveTimes } from '../../shared/tour/time.ts';
import type { Tour } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { Thumbnails } from '../thumbnails.ts';

/** How long each frame stays before the next fades in, and how long the fade takes. */
export const HOLD_MS = 3000;
export const FADE_MS = 1500;

/** People who ask for less motion get the frames without a fade. */
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

export interface PresentOptions {
  i18n: I18n;
  tour: Tour;
  thumbnails: Thumbnails;
  /** Where the slideshow goes; it covers the window. */
  root: HTMLElement;
  /** The frame to start from. */
  start?: number;
  onClose?(): void;
}

export function present(options: PresentOptions): { close(): void } {
  const { i18n, tour, thumbnails, root, onClose } = options;
  const frames = tour.frames;
  const times = resolveTimes(frames);
  const reduced = matchMedia(REDUCED_MOTION).matches;
  const controller = new AbortController();
  const { signal } = controller;

  const canvases = [0, 1].map(() => h.canvas({ class: 'present-frame', 'aria-hidden': 'true' }));
  const caption = h.p({ class: 'present-caption', 'aria-live': 'polite' });
  const pause = h.button({ class: 'button button-quiet', type: 'button' });
  const control = (label: string, onClick: () => void) =>
    h.button({ class: 'button button-quiet', type: 'button', on: { click: onClick } }, label);
  const overlay = h.div(
    {
      class: 'present',
      role: 'dialog',
      tabindex: -1,
      'aria-label': i18n.t('editor.present.label', { name: tour.name }),
      style: `--fade: ${reduced ? 0 : FADE_MS}ms`,
    },
    ...canvases,
    h.div(
      { class: 'present-bar' },
      caption,
      h.div(
        { class: 'present-controls' },
        control(i18n.t('editor.present.previous'), () => go(index - 1)),
        pause,
        control(i18n.t('editor.present.next'), () => go(index + 1)),
        control(i18n.t('editor.present.close'), () => close()),
      ),
    ),
  );

  overlay.setAttribute('aria-modal', 'true');

  let index = Math.max(0, Math.min(frames.length - 1, options.start ?? 0));
  /** Which canvas is showing. */
  let front = 0;
  let playing = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts shows, so a slow draw never replaces a newer one. */
  let shown = 0;

  /** The drawing size: the frame's aspect ratio, as large as fits the window. */
  function size() {
    const aspect = tour.output.width / tour.output.height;
    const w = Math.min(innerWidth, innerHeight * aspect);
    return { width: Math.round(w), height: Math.round(w / aspect) };
  }

  async function show(i: number, fade: boolean) {
    const n = ++shown;
    clearTimeout(timer);
    const frame = frames[i];
    if (!frame) return;
    const back = 1 - front;
    const canvas = fade ? canvases[back]! : canvases[front]!;
    const { width, height } = size();
    for (const c of canvases) {
      c.style.width = `${width}px`;
      c.style.height = `${height}px`;
    }
    await thumbnails.draw(canvas, frame.rect, width, height);
    if (signal.aborted || n !== shown) return;
    canvas.dataset.id = frame.id;
    if (fade) {
      canvases[front]!.classList.remove('shown');
      canvas.classList.add('shown');
      front = back;
    } else {
      canvas.classList.add('shown');
    }
    caption.textContent = i18n.t('editor.present.caption', {
      number: i + 1,
      count: frames.length,
      time: times[i]!.slice(0, 5),
    });
    overlay.dataset.index = String(i);
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (playing && frames.length > 1) {
      timer = setTimeout(() => go(index + 1), HOLD_MS + (reduced ? 0 : FADE_MS));
    }
  }

  function go(i: number) {
    index = (i + frames.length) % frames.length;
    void show(index, true);
  }

  function setPlaying(on: boolean) {
    playing = on;
    pause.textContent = i18n.t(on ? 'editor.present.pause' : 'editor.present.play');
    pause.setAttribute('aria-pressed', String(!on));
    if (on) schedule();
    else clearTimeout(timer);
  }
  pause.addEventListener('click', () => setPlaying(!playing));

  function close() {
    if (signal.aborted) return;
    clearTimeout(timer);
    controller.abort();
    overlay.remove();
    onClose?.();
  }

  // The slideshow owns the keyboard while it's open: no key reaches the editor's shortcuts
  // (Delete would remove a frame behind it). Keys it doesn't use, like Tab, still work.
  addEventListener(
    'keydown',
    (e) => {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) setPlaying(!playing);
      else return;
      e.preventDefault();
    },
    { signal, capture: true },
  );
  addEventListener('resize', () => void show(index, false), { signal });

  setPlaying(true);
  root.append(overlay);
  overlay.focus();
  void show(index, false);
  return { close };
}
