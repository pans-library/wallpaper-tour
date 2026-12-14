import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';

/** The server only ever listens on loopback. Remote access is parked (laptop only). */
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 4317;

const webRoot = fileURLToPath(new URL('../../dist/web/', import.meta.url));

export function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async () => ({ ok: true }));

  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
  }

  return app;
}
