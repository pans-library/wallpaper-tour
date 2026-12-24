/**
 * Whether the page can reach its server. The server runs on this computer, so a small health
 * check every couple of seconds costs nothing, and a screen that asks for nothing itself (an
 * idle editor) notices too. After the server's timeout without an answer the state becomes
 * `disconnected`; the checks go on, so it clears by itself.
 */
import { DEFAULT_DISCONNECT_TIMEOUT_MS, signOfLifeMs, type Health } from '../shared/connection.ts';
import { api } from './api.ts';

/** When a check is given up, so that a server that hangs doesn't hold up the next one. */
const GIVE_UP_MS = 5000;

type Listener = (connected: boolean) => void;

export class Connection {
  #timeoutMs = DEFAULT_DISCONNECT_TIMEOUT_MS;
  #connected = true;
  #lastContact = Date.now();
  #listeners = new Set<Listener>();
  #checking: Promise<boolean> | null = null;
  #next: ReturnType<typeof setTimeout> | undefined;
  /** Runs from the first check that fails until the timeout is up. */
  #deadline: ReturnType<typeof setTimeout> | undefined;

  get connected(): boolean {
    return this.#connected;
  }

  get timeoutMs(): number {
    return this.#timeoutMs;
  }

  onChange(listener: Listener): void {
    this.#listeners.add(listener);
  }

  /** Starts checking. Pauses while the tab is hidden: nobody is looking, and timers there lag. */
  start(): void {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return void this.check();
      clearTimeout(this.#next);
      this.#clearDeadline();
    });
    void this.check();
  }

  /** Asks the server now. True if it answered. */
  check(): Promise<boolean> {
    this.#checking ??= this.#ask().finally(() => (this.#checking = null));
    return this.#checking;
  }

  async #ask(): Promise<boolean> {
    clearTimeout(this.#next);
    const asked = Date.now();
    let answered = false;
    // A late answer starts the countdown but still counts when it comes: on a page busy drawing,
    // it can be the page that is slow to read it. Giving up here would discard every answer.
    const late = setTimeout(() => this.#failed(asked), this.#timeoutMs / 2);
    try {
      const signal = AbortSignal.timeout(GIVE_UP_MS);
      const health = await api<Partial<Health>>('/api/health', { signal });
      if (health.disconnectTimeoutMs) this.#timeoutMs = health.disconnectTimeoutMs;
      answered = true;
    } catch {
      // Refused, given up, or something else on this port: no contact.
    }
    clearTimeout(late);
    if (answered) {
      this.#lastContact = Date.now();
      this.#clearDeadline();
      this.#set(true);
    } else this.#failed(asked);
    if (!document.hidden) {
      this.#next = setTimeout(() => void this.check(), signOfLifeMs(this.#timeoutMs));
    }
    return answered;
  }

  #failed(asked: number) {
    if (!this.#connected || this.#deadline || document.hidden) return;
    const every = signOfLifeMs(this.#timeoutMs);
    // Counted from the last answer, unless checks were paused since (a hidden tab, a computer
    // asleep). One more check always fits in before the page says anything.
    const since = Math.max(this.#lastContact, asked - every);
    const left = since + this.#timeoutMs - Date.now();
    this.#deadline = setTimeout(() => this.#set(false), Math.max(left, every));
  }

  #clearDeadline() {
    clearTimeout(this.#deadline);
    this.#deadline = undefined;
  }

  #set(connected: boolean) {
    if (this.#connected === connected) return;
    this.#connected = connected;
    for (const listener of this.#listeners) listener(connected);
  }
}

/** The page's one connection; main.ts starts it. */
export const connection = new Connection();
