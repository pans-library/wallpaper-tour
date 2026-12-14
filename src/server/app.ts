import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { JobRunner, type JobRunnerOptions } from './job-runner.ts';
import { jobRoutes } from './jobs-routes.ts';
import { listSources } from './library.ts';
import type { Workspace } from '../shared/workspace.ts';

/** The server only ever listens on loopback. Remote access is parked (laptop only). */
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 4317;

const webRoot = fileURLToPath(new URL('../../dist/web/', import.meta.url));

export interface AppOptions {
  workspace: Workspace;
  /** Job runner settings; tests shorten the progress intervals. */
  jobs?: Omit<JobRunnerOptions, 'workspace'>;
}

export function buildApp({ workspace, jobs }: AppOptions) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const runner = new JobRunner({ workspace, ...jobs });
  app.addHook('onClose', () => runner.close());

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/workspace', async () => ({ path: workspace.root }));

  app.get('/api/library', async () => ({ sources: await listSources(workspace) }));

  jobRoutes(app, runner, workspace);

  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
  }

  return app;
}
