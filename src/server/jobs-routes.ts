/**
 * Job API.
 *   POST   /api/jobs              { kind: 'tile', source }  → 202 job | 409 { error, running }
 *   GET    /api/jobs              → { running, jobs }
 *   GET    /api/jobs/:id          → job
 *   DELETE /api/jobs/:id          → 202 while it stops | 409 if it isn't running
 *   GET    /api/jobs/:id/events   → server-sent events: one `job` event per update, then closes
 */
import { stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { JobInfo } from '../shared/jobs.ts';
import { resolveInWorkspace, type Workspace } from '../shared/workspace.ts';
import { JobBusyError, type JobRunner } from './job-runner.ts';

export function jobRoutes(app: FastifyInstance, runner: JobRunner, workspace: Workspace) {
  app.post<{ Body: { kind: 'tile'; source: string } }>(
    '/api/jobs',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'source'],
          properties: { kind: { const: 'tile' }, source: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      const { source } = req.body;
      const file = resolveInWorkspace(workspace, source);
      if (!file) return reply.code(400).send({ error: 'outside-workspace' });
      if (!(await stat(file).catch(() => null))?.isFile()) {
        return reply.code(404).send({ error: 'not-found' });
      }
      try {
        return reply.code(202).send(runner.start('tile', { source }));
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
    const stop = () => {
      runner.off('update', onUpdate);
      res.end();
    };
    write(job);
    if (job.state !== 'running') return stop();
    runner.on('update', onUpdate);
    req.raw.on('close', () => runner.off('update', onUpdate));
  });
}
