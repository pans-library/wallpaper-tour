import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { exportRoutes, revealInFinder, type Reveal } from './exports-routes.ts';
import { JobRunner, type JobRunnerOptions } from './job-runner.ts';
import { jobRoutes } from './jobs-routes.ts';
import { listSources } from './library.ts';
import { registerRequestGuard } from './request-guard.ts';
import { tileRoutes } from './tiles-routes.ts';
import { tourRoutes } from './tours-routes.ts';
import { DEFAULT_DISCONNECT_TIMEOUT_MS, signOfLifeMs, type Health } from '../shared/connection.ts';
import { DEFAULT_PORT } from '../shared/settings.ts';
import type { Workspace } from '../shared/workspace.ts';

/** The server only ever listens on loopback. Remote access is parked (laptop only). */
export const HOST = '127.0.0.1';

const webRoot = fileURLToPath(new URL('../../dist/web/', import.meta.url));

/** The Vite dev server's port (vite.config.ts); its origin may make changes under `npm run dev`. */
export const DEV_PORT = 5173;

export interface AppOptions {
  workspace: Workspace;
  /** The port the app is served on. */
  port?: number;
  /** Also accept changes from the Vite dev server's origin. */
  dev?: boolean;
  /** Request logging; on unless NODE_ENV is `test`. */
  logger?: boolean;
  /** Job runner settings; tests shorten the progress intervals. */
  jobs?: Omit<JobRunnerOptions, 'workspace'>;
  /** How long a page waits without contact before it says it is disconnected. */
  disconnectTimeoutMs?: number;
  /** Shows an export folder; Finder by default. Tests record the call instead. */
  reveal?: Reveal;
}

export function buildApp({
  workspace,
  port = DEFAULT_PORT,
  dev = false,
  jobs,
  disconnectTimeoutMs = DEFAULT_DISCONNECT_TIMEOUT_MS,
  reveal = revealInFinder,
  logger = process.env.NODE_ENV !== 'test',
}: AppOptions) {
  // A local app has no clients to drain politely: closing it ends every connection, including
  // keep-alive ones a browser tab still holds, so stopping the server never waits on a tab.
  const app = Fastify({ logger, forceCloseConnections: true });
  registerRequestGuard(app, { port, extraOriginPorts: dev ? [DEV_PORT] : [] });
  const runner = new JobRunner({ workspace, ...jobs });
  app.addHook('onClose', () => runner.close());

  app.get('/api/health', async (): Promise<Health> => ({ ok: true, disconnectTimeoutMs }));

  // Free space is what the Library header shows next to the tile caches' size.
  app.get('/api/workspace', async () => {
    const fs = await statfs(workspace.root).catch(() => null);
    return { path: workspace.root, freeBytes: fs ? fs.bavail * fs.bsize : null };
  });

  app.get('/api/library', async () => ({ sources: await listSources(workspace) }));

  jobRoutes(app, runner, workspace, signOfLifeMs(disconnectTimeoutMs));
  tileRoutes(app, workspace, runner);
  tourRoutes(app, workspace);
  exportRoutes(app, workspace, reveal);

  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
    // index.html links favicon.svg, but some browsers still ask for /favicon.ico on their own.
    // They read the type from the response, so the SVG answers there too.
    app.get('/favicon.ico', (_req, reply) => reply.sendFile('favicon.svg'));
  }

  return app;
}
