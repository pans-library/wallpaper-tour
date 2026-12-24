import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, HOST } from '../../src/server/app.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';

describe('server', () => {
  let dir: string;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-server-'));
    const workspace = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(workspace);
    app = buildApp({ workspace });
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('binds to loopback only', () => {
    expect(HOST).toBe('127.0.0.1');
  });

  it('answers the health check, with the timeout the page should use', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, disconnectTimeoutMs: 10_000 });
  });

  it('reports the workspace folder and the free space on its disk', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspace' });
    const body = res.json<{ path: string; freeBytes: number }>();
    expect(body.path).toBe(dir);
    expect(body.freeBytes).toBeGreaterThan(0);
  });

  it('lists an empty library', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/library' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sources: [] });
  });
});
