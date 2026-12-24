/**
 * How the page and the server agree on whether they are in contact. The server owns the timeout
 * and tells the page in its health check. No Node imports: the page uses this too.
 */

/** How long without contact before the page says it is disconnected. */
export const DEFAULT_DISCONNECT_TIMEOUT_MS = 10_000;

const MIN_SECONDS = 1;
const MAX_SECONDS = 3600;

/** The answer to `GET /api/health`. */
export interface Health {
  ok: true;
  disconnectTimeoutMs: number;
}

/**
 * Reads DISCONNECT_TIMEOUT, in seconds: the default when it isn't set, null when it isn't a
 * number from 1 to 3600.
 */
export function parseDisconnectTimeout(value: string | undefined): number | null {
  const text = value?.trim();
  if (!text) return DEFAULT_DISCONNECT_TIMEOUT_MS;
  const seconds = Number(text);
  if (!(seconds >= MIN_SECONDS && seconds <= MAX_SECONDS)) return null;
  return Math.round(seconds * 1000);
}

/**
 * How often to show a sign of life: the page's health checks, and the server's heartbeat on a
 * job's event stream. Several fit in the timeout, so one that is late or lost changes nothing.
 */
export function signOfLifeMs(disconnectTimeoutMs: number): number {
  return Math.min(2500, disconnectTimeoutMs / 4);
}
