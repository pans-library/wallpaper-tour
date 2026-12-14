/**
 * Project API: tours under `tours/<slug>/tour.json`.
 *   GET  /api/tours        → { tours }, most recently saved first ("recent projects")
 *   POST /api/tours        tour.json body → 201, the saved tour. Also how a tour.json file is
 *                          opened or imported: the browser reads the file and posts it.
 *   GET  /api/tours/:slug  → the tour, its version (also the ETag), rule issues, source check
 *   PUT  /api/tours/:slug  tour.json body, with If-Match: the version it was edited from →
 *                          200, the saved tour | 409 { current } if it changed since (another
 *                          tab saved) | 428 without If-Match
 * A body that doesn't match the schema gets 422 with the issues, and nothing is written.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  createTour,
  listProjects,
  loadTour,
  saveTour,
  TourStoreError,
  type LoadedTour,
} from '../shared/tour/store.ts';
import type { Workspace } from '../shared/workspace.ts';

const STATUS: Record<TourStoreError['code'], number> = {
  'bad-slug': 400,
  'not-found': 404,
  conflict: 409,
  'invalid-json': 422,
  'invalid-tour': 422,
};

function send(reply: FastifyReply, loaded: LoadedTour, code = 200) {
  return reply.code(code).header('etag', `"${loaded.version}"`).send(loaded);
}

function fail(reply: FastifyReply, err: unknown) {
  if (!(err instanceof TourStoreError)) throw err;
  return reply.code(STATUS[err.code]).send({
    error: err.code,
    ...(err.issues.length > 0 ? { issues: err.issues } : {}),
    ...(err.current ? { current: err.current } : {}),
  });
}

/** The version in an If-Match header: `"abc"`, `W/"abc"` or a bare `abc`. */
export function versionFromIfMatch(header: string | undefined): string | null {
  const match = header?.trim().match(/^(?:W\/)?"?([^",\s]+)"?$/);
  return match?.[1] ?? null;
}

export function tourRoutes(app: FastifyInstance, workspace: Workspace) {
  app.get('/api/tours', async () => ({ tours: await listProjects(workspace) }));

  app.post('/api/tours', async (req, reply) => {
    try {
      return send(reply, await createTour(workspace, req.body), 201);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get<{ Params: { slug: string } }>('/api/tours/:slug', async (req, reply) => {
    try {
      return send(reply, await loadTour(workspace, req.params.slug));
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put<{ Params: { slug: string } }>('/api/tours/:slug', async (req, reply) => {
    const version = versionFromIfMatch(req.headers['if-match']);
    if (!version) return reply.code(428).send({ error: 'version-required' });
    try {
      return send(reply, await saveTour(workspace, req.params.slug, req.body, version));
    } catch (err) {
      return fail(reply, err);
    }
  });
}
