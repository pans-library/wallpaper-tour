/**
 * Keeps web pages in the user's browser from using the server. It only listens on 127.0.0.1,
 * but a page can still reach it in two ways:
 *
 * - DNS rebinding: a site points its own hostname at 127.0.0.1 and calls the API as if it
 *   were the app. Stopped by accepting only loopback hostnames in `Host`. The port isn't
 *   checked: the attacker's hostname is what gives it away.
 * - Cross-site requests (CSRF): a page posts to http://127.0.0.1:<port>/api/… directly. Stopped
 *   by rejecting a foreign `Origin` on requests that change things, and by accepting only JSON
 *   bodies, which a page can't send cross-site without a CORS preflight the server never grants.
 *
 * Programs on the same Mac (curl, scripts) send no `Origin` and pass. They run as the user
 * already, so the server doesn't try to keep them out.
 *
 * There's deliberately no startup key or token: the UI page would have to carry it, and anything
 * that can load the page could read it. These two checks stop the browser attacks without
 * a token in URLs, in Playwright or in the CLI.
 */
import type { FastifyInstance } from 'fastify';

/** Hostnames the server answers to. */
export const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

/** Methods that change something; GET, HEAD and OPTIONS don't. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface RequestGuardOptions {
  /** The port the app is served on, for its own origin. */
  port: number;
  /** More ports whose loopback origins may make changes: the Vite dev server under `npm run dev`. */
  extraOriginPorts?: readonly number[];
}

/** The origins allowed to make changes: loopback hostnames on the given ports, over http. */
export function allowedOrigins(ports: readonly number[]): Set<string> {
  const origins = new Set<string>();
  for (const port of ports) {
    for (const hostname of LOOPBACK_HOSTNAMES) origins.add(`http://${hostname}:${port}`);
  }
  return origins;
}

/** The hostname part of a Host header (`127.0.0.1:4317` → `127.0.0.1`); null if it's malformed. */
export function hostnameOf(host: string | undefined): string | null {
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function registerRequestGuard(app: FastifyInstance, options: RequestGuardOptions) {
  const origins = allowedOrigins([options.port, ...(options.extraOriginPorts ?? [])]);

  app.addHook('onRequest', async (req, reply) => {
    const hostname = hostnameOf(req.headers.host);
    if (!hostname || !LOOPBACK_HOSTNAMES.has(hostname)) {
      return reply.code(403).send({ error: 'host-not-allowed' });
    }
    if (!UNSAFE_METHODS.has(req.method)) return;

    const origin = req.headers.origin;
    if (origin !== undefined && !origins.has(origin)) {
      return reply.code(403).send({ error: 'origin-not-allowed' });
    }
    const type = req.headers['content-type'];
    if (type !== undefined && !/^application\/json\s*(;|$)/i.test(type)) {
      return reply.code(415).send({ error: 'json-required' });
    }
  });
}
