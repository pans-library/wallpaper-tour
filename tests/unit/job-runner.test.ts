import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { JobBusyError, JobRunner } from '../../src/server/job-runner.ts';
import type { JobInfo } from '../../src/shared/jobs.ts';
import { ensureWorkspace, workspaceAt, type Workspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

const fixture = (name: string) => resolve(import.meta.dirname, '../fixtures/workers', name);

function until(runner: JobRunner, id: string, state: JobInfo['state'] | 'finished') {
  return new Promise<JobInfo>((done) => {
    const check = (info: JobInfo) => {
      if (info.id !== id) return;
      if (state === 'finished' ? info.state !== 'running' : info.state === state) {
        runner.off('update', check);
        done(info);
      }
    };
    runner.on('update', check);
  });
}

/** Parses an SSE body into its `job` events. */
function events(body: string): JobInfo[] {
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('event: job\n'))
    .map((block) => JSON.parse(block.slice('event: job\ndata: '.length)) as JobInfo);
}

describe('job runner', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-jobs-'));
    ws = workspaceAt(dir);
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, 600, 400, 'tif');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  describe('one job at a time', () => {
    const runner = new JobRunner({
      // Its worker stands in for a job and touches no files.
      workspace: workspaceAt(tmpdir()),
      workerPath: fixture('slow.ts'),
      progressThrottleMs: 0,
    });
    afterEach(() => runner.close());

    it('refuses a second job while one runs, and allows one after cancelling', async () => {
      const progressed = new Promise<void>((done) =>
        runner.on('update', (info) => {
          if (info.progress?.done === 3) done();
        }),
      );
      const first = runner.start('tile', { source: 'sources/a.tif' });
      const busy = (() => {
        try {
          runner.start('tile', { source: 'sources/b.tif' });
        } catch (err) {
          return err;
        }
      })();
      expect(busy).toBeInstanceOf(JobBusyError);
      expect((busy as JobBusyError).running.id).toBe(first.id);
      await progressed;

      const ended = until(runner, first.id, 'finished');
      expect(runner.cancel(first.id)).toBe(true);
      const info = await ended;
      expect(info).toMatchObject({ state: 'cancelled', error: null });
      expect(info.progress).toMatchObject({ done: 3, total: 10 });
      expect(info.progress!.etaSeconds).toBeGreaterThan(0);
      expect(runner.running).toBeNull();
      expect(runner.cancel(first.id)).toBe(false);

      const second = runner.start('tile', { source: 'sources/b.tif' });
      expect(runner.running?.id).toBe(second.id);
      expect(runner.list().map((j) => j.id)).toEqual([second.id, first.id]);
    });
  });

  it("isn't put off by the messages Node adds under `node --watch`", async () => {
    const watched = await mkdtemp(join(tmpdir(), 'wt-watched-'));
    const workspace = workspaceAt(watched);
    await ensureWorkspace(workspace);
    await makeSourceImage(workspace.sources, 600, 400, 'tif');
    // What `npm run dev` leaves in the server's environment, and so in the worker's: the real
    // worker then also reports each module it loads.
    const runner = new JobRunner({ workspace, workerEnv: { WATCH_REPORT_DEPENDENCIES: '1' } });
    const { id } = runner.start('tile', { source: 'sources/source.tif' });
    const info = await until(runner, id, 'finished');
    await runner.close();
    await rm(watched, { recursive: true, force: true });
    expect(info).toMatchObject({ state: 'done', error: null });
  });

  it('reports a worker that dies without a result', async () => {
    const runner = new JobRunner({ workspace: ws, workerPath: fixture('crash.ts') });
    const job = runner.start('tile', { source: 'sources/source.tif' });
    const info = await until(runner, job.id, 'finished');
    expect(info.state).toBe('failed');
    expect(info.error).toEqual({
      code: 'crashed',
      message: 'worker exited (code 3) without a result',
    });
  });

  it('removes the temp folder of a worker that dies part-way, and only inside tiles/', async () => {
    const runner = new JobRunner({ workspace: ws, workerPath: fixture('crash-with-temp.ts') });
    const job = runner.start('tile', { source: 'sources/source.tif' });
    expect(await until(runner, job.id, 'finished')).toMatchObject({ state: 'failed' });
    expect((await readdir(ws.tiles)).filter((n) => n.startsWith('.'))).toEqual([]);

    // An export's temp folder in exports/ is removed the same way.
    process.env.WT_TEMP_NAME = '../exports/.tmp-export-crash';
    try {
      const exp = runner.start('export', { tour: 'any', fingerprints: false });
      await until(runner, exp.id, 'finished');
      expect(await readdir(ws.exports)).toEqual([]);
    } finally {
      delete process.env.WT_TEMP_NAME;
    }

    // A folder outside tiles/ and exports/, or not a .tmp-* one, is never removed.
    process.env.WT_TEMP_NAME = '../keep-me';
    try {
      const other = runner.start('tile', { source: 'sources/source.tif' });
      await until(runner, other.id, 'finished');
      expect(await readdir(ws.root)).toContain('keep-me');
    } finally {
      delete process.env.WT_TEMP_NAME;
      await rm(join(ws.root, 'keep-me'), { recursive: true, force: true });
    }
  });

  describe('API', () => {
    const app = () =>
      buildApp({ workspace: ws, jobs: { progressThrottleMs: 0, workerProgressMs: 5 } });

    it('runs a real tile job in a child process and streams its progress', async () => {
      const server = app();
      try {
        const res = await server.inject({
          method: 'POST',
          url: '/api/jobs',
          payload: { kind: 'tile', source: 'sources/source.tif' },
        });
        expect(res.statusCode).toBe(202);
        const job = res.json<JobInfo>();
        expect(job).toMatchObject({
          kind: 'tile',
          state: 'running',
          params: { source: 'sources/source.tif' },
        });

        const busy = await server.inject({
          method: 'POST',
          url: '/api/jobs',
          payload: { kind: 'tile', source: 'sources/source.tif' },
        });
        expect(busy.statusCode).toBe(409);
        expect(busy.json()).toMatchObject({ error: 'job-running', running: { id: job.id } });

        // The stream sends the current state, every update, and closes when the job ends.
        const stream = await server.inject({ method: 'GET', url: `/api/jobs/${job.id}/events` });
        expect(stream.headers['content-type']).toBe('text/event-stream; charset=utf-8');
        const seen = events(stream.body);
        expect(seen[0]!.state).toBe('running');
        const last = seen.at(-1)!;
        expect(last.state).toBe('done');
        expect(last.progress).toEqual({ done: 12, total: 12, etaSeconds: 0 });
        expect(last.result).toMatchObject({
          cache: 'source-600x400',
          manifest: { build: { tiles: 12 } },
        });
        expect(await readdir(join(ws.tiles, 'source-600x400'))).toContain('manifest.json');

        const after = await server.inject({ method: 'GET', url: `/api/jobs/${job.id}/events` });
        expect(events(after.body).map((e) => e.state)).toEqual(['done']);

        const list = await server.inject({ method: 'GET', url: '/api/jobs' });
        expect(list.json()).toMatchObject({ running: null, jobs: [{ id: job.id, state: 'done' }] });
        expect(
          (await server.inject({ method: 'DELETE', url: `/api/jobs/${job.id}` })).statusCode,
        ).toBe(409);
      } finally {
        await server.close();
      }
    });

    it('reports a failing job with its code', async () => {
      const server = app();
      try {
        await writeFile(join(ws.sources, 'bad.tif'), 'not a tiff');
        const res = await server.inject({
          method: 'POST',
          url: '/api/jobs',
          payload: { kind: 'tile', source: 'sources/bad.tif' },
        });
        const stream = await server.inject({
          method: 'GET',
          url: `/api/jobs/${res.json<JobInfo>().id}/events`,
        });
        expect(events(stream.body).at(-1)).toMatchObject({
          state: 'failed',
          error: { code: 'unreadable' },
        });
      } finally {
        await server.close();
      }
    });

    it('checks the request before starting anything', async () => {
      const server = app();
      try {
        const post = (payload: object) =>
          server.inject({ method: 'POST', url: '/api/jobs', payload });
        expect((await post({ kind: 'tile', source: '../x.tif' })).json()).toEqual({
          error: 'outside-workspace',
        });
        expect((await post({ kind: 'tile', source: 'sources/none.tif' })).statusCode).toBe(404);
        expect((await post({ kind: 'export', source: 'sources/source.tif' })).statusCode).toBe(400);
        expect((await server.inject({ method: 'GET', url: '/api/jobs/nope' })).statusCode).toBe(
          404,
        );
        expect(
          (await server.inject({ method: 'GET', url: '/api/jobs/nope/events' })).statusCode,
        ).toBe(404);
        expect((await server.inject({ method: 'GET', url: '/api/jobs' })).json()).toEqual({
          running: null,
          jobs: [],
        });
      } finally {
        await server.close();
      }
    });

    it('cancels a real tile job and removes its half-written folder', async () => {
      await mkdir(join(ws.sources, 'big'), { recursive: true });
      await makeSourceImage(join(ws.sources, 'big'), 6000, 4000, 'tif');
      const server = app();
      try {
        const res = await server.inject({
          method: 'POST',
          url: '/api/jobs',
          payload: { kind: 'tile', source: 'sources/big/source.tif' },
        });
        const id = res.json<JobInfo>().id;
        // Cancel once some tiles are on disk.
        const streamed = server.inject({ method: 'GET', url: `/api/jobs/${id}/events` });
        await new Promise<void>((done) => {
          const check = setInterval(async () => {
            const job = (
              await server.inject({ method: 'GET', url: `/api/jobs/${id}` })
            ).json<JobInfo>();
            if ((job.progress?.done ?? 0) > 0) {
              clearInterval(check);
              done();
            }
          }, 5);
        });
        expect((await server.inject({ method: 'DELETE', url: `/api/jobs/${id}` })).statusCode).toBe(
          202,
        );
        const last = events((await streamed).body).at(-1)!;
        expect(last.state).toBe('cancelled');
        expect(last.progress!.done).toBeLessThan(last.progress!.total);
        // By the time the job reports cancelled, its folder is gone, and stays gone.
        expect((await readdir(ws.tiles)).filter((n) => n.startsWith('.'))).toEqual([]);
        await new Promise((r) => setTimeout(r, 500));
        expect((await readdir(ws.tiles)).filter((n) => n.startsWith('.'))).toEqual([]);
      } finally {
        await server.close();
        await rm(join(ws.sources, 'big'), { recursive: true, force: true });
      }
    });

    it('cancels a running job, and stops it when the server closes', async () => {
      const server = buildApp({ workspace: ws, jobs: { workerPath: fixture('slow.ts') } });
      const res = await server.inject({
        method: 'POST',
        url: '/api/jobs',
        payload: { kind: 'tile', source: 'sources/source.tif' },
      });
      const id = res.json<JobInfo>().id;
      expect((await server.inject({ method: 'DELETE', url: `/api/jobs/${id}` })).statusCode).toBe(
        202,
      );
      const stream = await server.inject({ method: 'GET', url: `/api/jobs/${id}/events` });
      expect(events(stream.body).at(-1)!.state).toBe('cancelled');

      const again = await server.inject({
        method: 'POST',
        url: '/api/jobs',
        payload: { kind: 'tile', source: 'sources/source.tif' },
      });
      expect(again.statusCode).toBe(202);
      // Closing the server stops the running job rather than leaving an orphan process.
      await expect(server.close()).resolves.toBeUndefined();
    });

    it('sends heartbeats while a followed job has no news', async () => {
      const server = buildApp({
        workspace: ws,
        jobs: { workerPath: fixture('slow.ts') },
        disconnectTimeoutMs: 40,
      });
      try {
        const res = await server.inject({
          method: 'POST',
          url: '/api/jobs',
          payload: { kind: 'tile', source: 'sources/source.tif' },
        });
        const id = res.json<JobInfo>().id;
        const streamed = server.inject({ method: 'GET', url: `/api/jobs/${id}/events` });
        await new Promise((r) => setTimeout(r, 300));
        await server.inject({ method: 'DELETE', url: `/api/jobs/${id}` });
        const { body } = await streamed;
        expect(body.split('event: heartbeat\n').length - 1).toBeGreaterThanOrEqual(2);
      } finally {
        await server.close();
      }
    });

    it('closes while a browser is still following a job', async () => {
      const server = buildApp({ workspace: ws, jobs: { workerPath: fixture('slow.ts') } });
      await server.listen({ host: '127.0.0.1', port: 0 });
      const { port } = server.server.address() as { port: number };
      const res = await server.inject({
        method: 'POST',
        url: '/api/jobs',
        payload: { kind: 'tile', source: 'sources/source.tif' },
      });
      // A real connection, held open the way EventSource holds it.
      const stream = await fetch(
        `http://127.0.0.1:${port}/api/jobs/${res.json<JobInfo>().id}/events`,
      );
      const reader = stream.body!.getReader();
      await reader.read();
      const closed = server.close().then(() => 'closed');
      const timeout = new Promise((r) => setTimeout(() => r('still open after 5 s'), 5000));
      expect(await Promise.race([closed, timeout])).toBe('closed');
    });
  });
});
