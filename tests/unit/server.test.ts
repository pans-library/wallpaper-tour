import { afterAll, describe, expect, it } from 'vitest';
import { buildApp, HOST } from '../../src/server/app.ts';

describe('server', () => {
  const app = buildApp();
  afterAll(() => app.close());

  it('binds to loopback only', () => {
    expect(HOST).toBe('127.0.0.1');
  });

  it('answers the health check', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});
