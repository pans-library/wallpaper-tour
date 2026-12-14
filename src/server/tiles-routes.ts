/**
 * Tile caches over HTTP.
 *   GET /tiles/<cache>/image.dzi, /tiles/<cache>/image_files/<level>/<col>_<row>.jpeg
 *     Plain static files, which is how OpenSeadragon loads a pyramid. Only finished caches are
 *     served: a folder needs its manifest, and the tiler's `.tmp-*` folders never count.
 *   GET /api/caches
 *     Every cache in `tiles/` with its state (ready, stale, source changed, source missing or
 *     half-written), what differs, and its size: what the cache panel shows, and where it
 *     offers a rebuild (a tile job, POST /api/jobs).
 */
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import { cacheStatus } from '../shared/tiles/cache.ts';
import { listCaches } from '../shared/tiles/inventory.ts';
import type { Workspace } from '../shared/workspace.ts';
import { dziUrl } from './library.ts';

export function tileRoutes(app: FastifyInstance, workspace: Workspace) {
  app.register(async (scope) => {
    scope.addHook('onRequest', async (req, reply) => {
      const name = decodeURIComponent(req.url.slice('/tiles/'.length).split(/[/?]/)[0] ?? '');
      const finished =
        name !== '' &&
        !name.startsWith('.') &&
        !name.includes('/') &&
        (await cacheStatus(join(workspace.tiles, name))) === 'ready';
      if (!finished) return reply.code(404).send({ error: 'not-found' });
    });
    await scope.register(fastifyStatic, {
      root: workspace.tiles,
      prefix: '/tiles/',
      decorateReply: false,
      index: false,
      list: false,
    });
  });

  app.get('/api/caches', async () => ({
    // The absolute folder path stays on the server.
    caches: (await listCaches(workspace)).map((c) => ({
      name: c.name,
      state: c.state,
      reasons: c.reasons,
      bytes: c.bytes,
      manifest: c.manifest,
      dzi: c.manifest ? dziUrl(c.name) : null,
    })),
  }));
}
