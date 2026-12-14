import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { listSources } from './library.ts';
import type { Workspace } from '../shared/workspace.ts';

/** The server only ever listens on loopback. Remote access is parked (laptop only). */
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 4317;

const webRoot = fileURLToPath(new URL('../../dist/web/', import.meta.url));

export interface AppOptions {
  workspace: Workspace;
}

export function buildApp({ workspace }: AppOptions) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/workspace', async () => ({ path: workspace.root }));

  app.get('/api/library', async () => ({ sources: await listSources(workspace) }));

  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
  }

  return app;
}
