/**
 * Job API.
 *   POST   /api/jobs              { kind: 'tile', source }
 *                                  { kind: 'export', tour, fingerprints? }
 *                                  → 202 job | 409 { error, running } | 404 nothing to tile/export
 *   GET    /api/jobs              → { running, jobs }
 *   GET    /api/jobs/:id          → job
 *   DELETE /api/jobs/:id          → 202 while it stops | 409 if it isn't running
 *   GET    /api/jobs/:id/events   → server-sent events: one `job` event per update, then closes;
 *                                  a `heartbeat` event every so often, so silence means trouble
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { JobInfo } from '../shared/jobs.ts';
import { isSlug, TOUR_FILE } from '../shared/tour/store.ts';
import { resolveInWorkspace, type Workspace } from '../shared/workspace.ts';

type JobRequest =
  { kind: 'tile'; source: string } | { kind: 'export'; tour: string; fingerprints?: boolean };
import { JobBusyError, type JobRunner } from './job-runner.ts';

export function jobRoutes(
  app: FastifyInstance,
  runner: JobRunner,
  workspace: Workspace,
  heartbeatMs: number,
) {
  app.post<{ Body: JobRequest }>(
    '/api/jobs',
    {
      schema: {
        body: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'source'],
              properties: { kind: { const: 'tile' }, source: { type: 'string', minLength: 1 } },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'tour'],
              properties: {
                kind: { const: 'export' },
                tour: { type: 'string', minLength: 1 },
                fingerprints: { type: 'boolean' },
              },
            },
          ],
        },
      },
    },
    async (req, reply) => {
      const body = req.body;
      // Check what the job needs before a process starts, so mistakes come back at once.
      if (body.kind === 'tile') {
        const file = resolveInWorkspace(workspace, body.source);
        if (!file) return reply.code(400).send({ error: 'outside-workspace' });
        if (!(await stat(file).catch(() => null))?.isFile()) {
          return reply.code(404).send({ error: 'not-found' });
        }
      } else if (
        !isSlug(body.tour) ||
        !(await stat(join(workspace.tours, body.tour, TOUR_FILE)).catch(() => null))
      ) {
        return reply.code(404).send({ error: 'not-found' });
      }
      try {
        const job =
          body.kind === 'tile'
            ? runner.start('tile', { source: body.source })
            : runner.start('export', { tour: body.tour, fingerprints: body.fingerprints === true });
        return reply.code(202).send(job);
      } catch (err) {
        if (err instanceof JobBusyError) {
          return reply.code(409).send({ error: 'job-running', running: err.running });
        }
        throw err;
      }
    },
  );

  app.get('/api/jobs', async () => ({ running: runner.running, jobs: runner.list() }));

  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = runner.get(req.params.id);
    return job ?? reply.code(404).send({ error: 'not-found' });
  });

  app.delete<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = runner.get(req.params.id);
    if (!job) return reply.code(404).send({ error: 'not-found' });
    if (!runner.cancel(job.id)) return reply.code(409).send({ error: 'not-running', job });
    return reply.code(202).send(job);
  });

  app.get<{ Params: { id: string } }>('/api/jobs/:id/events', (req, reply) => {
    const job = runner.get(req.params.id);
    if (!job) return reply.code(404).send({ error: 'not-found' });

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    const write = (info: JobInfo) => res.write(`event: job\ndata: ${JSON.stringify(info)}\n\n`);
    const onUpdate = (info: JobInfo) => {
      if (info.id !== job.id) return;
      write(info);
      if (info.state !== 'running') stop();
    };
    const heartbeat = setInterval(() => res.write('event: heartbeat\ndata: {}\n\n'), heartbeatMs);
    const unfollow = () => {
      clearInterval(heartbeat);
      runner.off('update', onUpdate);
    };
    const stop = () => {
      unfollow();
      res.end();
    };
    write(job);
    if (job.state !== 'running') return stop();
    runner.on('update', onUpdate);
    res.on('close', unfollow);
  });
}
