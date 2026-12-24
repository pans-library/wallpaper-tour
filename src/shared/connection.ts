/**
 * How the page and the server agree on whether they are in contact. The server owns the timeout
 * and tells the page in its health check. No Node imports: the page uses this too.
 */

/** How long without contact before the page says it is disconnected. */
export const DEFAULT_DISCONNECT_TIMEOUT_MS = 10_000;

/** The answer to `GET /api/health`. */
export interface Health {
  ok: true;
  disconnectTimeoutMs: number;
}

/**
 * How often to show a sign of life: the page's health checks, and the server's heartbeat on a
 * job's event stream. Several fit in the timeout, so one that is late or lost changes nothing.
 */
export function signOfLifeMs(disconnectTimeoutMs: number): number {
  return Math.min(2500, disconnectTimeoutMs / 4);
}
