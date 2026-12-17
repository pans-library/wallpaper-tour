/**
 * The tour being edited, and its saves. Every change is saved on its own shortly after it's
 * made: one PUT at a time, naming the version it was edited from. If the file changed since
 * (another tab, or a hand edit), the server refuses and returns what's on disk; the session
 * stops saving and reports a conflict for the user to settle.
 */
import type { Tour } from '../../shared/tour/types.ts';
import { api, ApiError, type LoadedTour } from '../api.ts';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed' | 'conflict';

export interface SessionEvents {
  /** The tour changed, here or from a settled conflict. */
  change(tour: Tour): void;
  status(status: SaveStatus): void;
  /** What's on disk now, when a save was refused. */
  conflict(current: LoadedTour): void;
}

/** How long after the last change a save starts. Drags change the tour many times a second. */
export const SAVE_DELAY_MS = 600;

const INITIAL_STATUS: SaveStatus = 'saved';

/** Saves still running in any session, including ones whose screen has closed. */
const inFlight = new Set<Promise<void>>();

/**
 * Resolves once every save started so far has finished. A screen leaving sends its last
 * changes as it goes; the next screen waits for them before it loads the tour, or it would
 * load the version from before them.
 */
export async function savesSettled(): Promise<void> {
  await Promise.allSettled([...inFlight]);
}

export class TourSession {
  readonly slug: string;
  #tour: Tour;
  #version: string;
  #status: SaveStatus = INITIAL_STATUS;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #saving: Promise<void> | null = null;
  #listeners: { [K in keyof SessionEvents]: Set<SessionEvents[K]> } = {
    change: new Set(),
    status: new Set(),
    conflict: new Set(),
  };
  constructor(loaded: LoadedTour) {
    this.slug = loaded.slug;
    this.#tour = loaded.tour;
    this.#version = loaded.version;
  }

  get tour(): Tour {
    return this.#tour;
  }

  get version(): string {
    return this.#version;
  }

  get status(): SaveStatus {
    return this.#status;
  }

  on<K extends keyof SessionEvents>(event: K, listener: SessionEvents[K]): () => void {
    this.#listeners[event].add(listener);
    return () => this.#listeners[event].delete(listener);
  }

  /** Applies a change and schedules a save. `edit` returns the new tour; never mutate. */
  change(edit: (tour: Tour) => Tour): void {
    this.#tour = edit(this.#tour);
    this.#emit('change', this.#tour);
    if (this.#status === 'conflict') return;
    this.#setStatus('pending');
    this.#schedule();
  }

  /** Saves now if anything is waiting. */
  async flush(): Promise<void> {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    if (this.#saving) await this.#saving;
    if (this.#status === 'pending' || this.#status === 'failed') await this.#save();
  }

  /** Settles a conflict by keeping this tab's tour, saved over what's on disk. */
  async keepMine(current: LoadedTour): Promise<void> {
    this.#version = current.version;
    this.#setStatus('pending');
    await this.flush();
  }

  #schedule() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.flush();
    }, SAVE_DELAY_MS);
  }

  async #save(): Promise<void> {
    const sent = this.#tour;
    this.#setStatus('saving');
    this.#saving = (async () => {
      try {
        const saved = await api<LoadedTour>(`/api/tours/${this.slug}`, {
          method: 'PUT',
          body: sent,
          headers: { 'if-match': `"${this.#version}"` },
        });
        this.#version = saved.version;
        // Changes made while the save was in flight still need saving.
        if (this.#tour === sent) this.#setStatus('saved');
        else {
          this.#setStatus('pending');
          this.#schedule();
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.body.current) {
          this.#setStatus('conflict');
          this.#emit('conflict', err.body.current as LoadedTour);
        } else {
          this.#setStatus('failed');
        }
      } finally {
        this.#saving = null;
      }
    })();
    const saving = this.#saving;
    inFlight.add(saving);
    void saving.finally(() => inFlight.delete(saving));
    await saving;
  }

  #setStatus(status: SaveStatus) {
    if (this.#status === status) return;
    this.#status = status;
    this.#emit('status', status);
  }

  #emit<K extends keyof SessionEvents>(event: K, ...args: Parameters<SessionEvents[K]>) {
    for (const listener of this.#listeners[event]) {
      (listener as (...a: Parameters<SessionEvents[K]>) => void)(...args);
    }
  }
}
