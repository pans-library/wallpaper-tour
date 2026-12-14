import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, DEV_PORT } from '../../src/server/app.ts';
import { allowedOrigins, hostnameOf } from '../../src/server/request-guard.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';

const PORT = 4317;

// What the guard stops and why is in src/server/request-guard.ts. Each test sends what a web
// page could send (a rebinding Host, a foreign Origin, a non-JSON body) and checks it's refused,
// and that the app's own requests and local tools still get through.
describe('request guard', () => {
  let dir: string;
  let app: ReturnType<typeof buildApp>;
  let devApp: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-guard-'));
    const workspace = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(workspace);
    // A route that changes something, standing in for POST /api/jobs and later ones.
    for (const a of [
      (app = buildApp({ workspace, port: PORT })),
      (devApp = buildApp({ workspace, port: PORT, dev: true })),
    ]) {
      a.post('/api/test-change', async (req) => ({ got: req.body ?? null }));
      a.delete('/api/test-change', async () => ({ deleted: true }));
    }
  });
  afterAll(async () => {
    await app.close();
    await devApp.close();
    await rm(dir, { recursive: true, force: true });
  });

  const json = { 'content-type': 'application/json' };

  it('answers only loopback hostnames in Host (DNS rebinding)', async () => {
    for (const host of ['127.0.0.1:4317', 'localhost:4317', 'LOCALHOST:4317', 'localhost']) {
      const res = await app.inject({ method: 'GET', url: '/api/health', headers: { host } });
      expect(res.statusCode, host).toBe(200);
    }
    for (const host of [
      'evil.example:4317',
      'evil.example',
      '127.0.0.1.nip.io:4317',
      '0.0.0.0:4317',
      '[::1]:4317',
    ]) {
      const res = await app.inject({ method: 'GET', url: '/api/library', headers: { host } });
      expect(res.statusCode, host).toBe(403);
      expect(res.json()).toEqual({ error: 'host-not-allowed' });
    }
    // Changes too, even with a matching Origin.
    const res = await app.inject({
      method: 'POST',
      url: '/api/test-change',
      headers: { host: 'evil.example:4317', origin: 'http://evil.example:4317', ...json },
      payload: '{}',
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses changes from another origin (CSRF)', async () => {
    for (const origin of [
      'https://evil.example',
      'http://localhost:8080',
      'http://127.0.0.1:5173',
      'https://127.0.0.1:4317',
      'null',
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/test-change',
        headers: { origin, ...json },
        payload: '{}',
      });
      expect(res.statusCode, origin).toBe(403);
      expect(res.json()).toEqual({ error: 'origin-not-allowed' });
    }
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/test-change',
      headers: { origin: 'https://evil.example' },
    });
    expect(del.statusCode).toBe(403);
  });

  it("accepts the app's own origin, and requests with no Origin (curl)", async () => {
    for (const origin of [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`, undefined]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/test-change',
        headers: { ...(origin ? { origin } : {}), ...json },
        payload: '{"a":1}',
      });
      expect(res.statusCode, String(origin)).toBe(200);
      expect(res.json()).toEqual({ got: { a: 1 } });
    }
    expect((await app.inject({ method: 'DELETE', url: '/api/test-change' })).statusCode).toBe(200);
  });

  it('accepts only JSON bodies on changes', async () => {
    for (const type of [
      'text/plain',
      'text/plain;charset=UTF-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'application/jsonp',
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/test-change',
        headers: { 'content-type': type },
        payload: '{"a":1}',
      });
      expect(res.statusCode, type).toBe(415);
      expect(res.json()).toEqual({ error: 'json-required' });
    }
    const charset = await app.inject({
      method: 'POST',
      url: '/api/test-change',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      payload: '{"a":1}',
    });
    expect(charset.statusCode).toBe(200);
  });

  it('lets reads through from any origin: the browser keeps their answers from other sites', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it("accepts the Vite dev server's origin only under npm run dev", async () => {
    const send = (a: typeof app) =>
      a.inject({
        method: 'POST',
        url: '/api/test-change',
        headers: { origin: `http://127.0.0.1:${DEV_PORT}`, ...json },
        payload: '{}',
      });
    expect((await send(app)).statusCode).toBe(403);
    expect((await send(devApp)).statusCode).toBe(200);
  });

  it('guards the job routes: no job starts or stops from another site', async () => {
    const start = (headers: Record<string, string>, payload: string) =>
      app.inject({ method: 'POST', url: '/api/jobs', headers, payload });
    const body = JSON.stringify({ kind: 'tile', source: 'sources/none.tif' });

    expect((await start({ origin: 'https://evil.example', ...json }, body)).statusCode).toBe(403);
    expect((await start({ 'content-type': 'text/plain' }, body)).statusCode).toBe(415);
    expect(
      (
        await start(
          { host: 'evil.example:4317', origin: 'http://evil.example:4317', ...json },
          body,
        )
      ).statusCode,
    ).toBe(403);
    // The app's own request gets through to the route (404: that source doesn't exist).
    expect((await start({ origin: `http://127.0.0.1:${PORT}`, ...json }, body)).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: '/api/jobs' })).json()).toEqual({
      running: null,
      jobs: [],
    });

    const cancel = await app.inject({
      method: 'DELETE',
      url: '/api/jobs/some-id',
      headers: { origin: 'https://evil.example' },
    });
    expect(cancel.statusCode).toBe(403);
    const events = await app.inject({
      method: 'GET',
      url: '/api/jobs/some-id/events',
      headers: { host: 'evil.example:4317' },
    });
    expect(events.statusCode).toBe(403);
  });

  it('parses Host headers and builds origins', () => {
    expect(hostnameOf('127.0.0.1:4317')).toBe('127.0.0.1');
    expect(hostnameOf('LocalHost')).toBe('localhost');
    expect(hostnameOf('a b')).toBeNull();
    expect(hostnameOf(undefined)).toBeNull();
    expect(hostnameOf('')).toBeNull();
    expect([...allowedOrigins([4317])]).toEqual(['http://127.0.0.1:4317', 'http://localhost:4317']);
  });
});
