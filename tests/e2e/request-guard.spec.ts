/**
 * The request guard (src/server/request-guard.ts) against requests a real browser sends, rather
 * than headers forged with curl. Each test starts the app on a temporary workspace with one
 * small source, so a request that got through would start a real tile job.
 *
 * The attacks assert only the effect: no job started, nothing read. Chrome's local-network
 * rules may stop a request before it reaches the server, or the guard may answer it; either way
 * the app must be untouched, so the tests hold however those rules change. What reached the
 * server is attached to each result as an annotation.
 *
 * The app is built with its real port, not `port: 0`: the guard allows changes only from the
 * app's own origin, which includes the port.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { buildApp } from '../../src/server/app.ts';
import { ensureWorkspace, resolveWorkspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

/** Another site, served by Playwright: the browser never resolves it. */
const EVIL = 'http://evil.test';
/** Mapped to 127.0.0.1 for the browser in playwright.config.ts, as a rebinding attack would. */
const REBIND_HOST = 'rebind.test';

const TILE_JOB = { kind: 'tile', source: 'sources/source.tif' };

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  await new Promise((r) => server.close(r));
  if (!address || typeof address !== 'object') throw new Error('no port');
  return address.port;
}

async function startApp() {
  const dir = await mkdtemp(join(tmpdir(), 'wt-guard-e2e-'));
  const workspace = resolveWorkspace({ WORKSPACE: dir });
  await ensureWorkspace(workspace);
  await makeSourceImage(workspace.sources, 64, 64);
  const port = await freePort();
  const app = buildApp({ workspace, port, logger: false });
  // What reached the server, for the report: not asserted, since Chrome decides that.
  const seen: string[] = [];
  app.addHook('onResponse', async (req, reply) => {
    seen.push(`${req.method} ${req.url} ${reply.statusCode}`);
  });
  await app.listen({ host: '127.0.0.1', port });
  return {
    port,
    seen,
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

type App = Awaited<ReturnType<typeof startApp>>;
let app: App;
test.beforeEach(async () => {
  app = await startApp();
});
test.afterEach(async () => {
  await app.close();
});

/** Jobs the app knows about, asked the way a local program asks (no Origin). */
async function jobs(request: APIRequestContext) {
  const res = await request.get(`${app.origin}/api/jobs`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { jobs: unknown[] }).jobs;
}

/**
 * Two attacker pages. A site on the internet: today Chrome's local-network rules stop its
 * requests before they reach the app. Another web server on this Mac (a different port on
 * 127.0.0.1): Chrome lets those through, so the guard is what answers them.
 */
const ATTACKERS = {
  'another site': async (page: Page) => {
    await page.route(`${EVIL}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: ATTACKER_PAGE }),
    );
    await page.goto(`${EVIL}/`);
    return async () => {};
  },
  'another local web server': async (page: Page) => {
    const server = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(ATTACKER_PAGE);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    return () => new Promise<void>((r) => server.close(() => r()));
  },
};
const ATTACKER_PAGE = '<!doctype html><title>attacker</title>';

for (const [name, open] of Object.entries(ATTACKERS)) {
  test(`a page on ${name} cannot start a job or read the library`, async ({ page, request }) => {
    const stop = await open(page);
    try {
      const tries = await page.evaluate(attack, {
        api: `${app.origin}/api/jobs`,
        library: `${app.origin}/api/library`,
        body: JSON.stringify(TILE_JOB),
      });
      // How each request ended depends on Chrome; what matters is the app.
      test
        .info()
        .annotations.push(
          { type: 'in the page', description: JSON.stringify(tries) },
          { type: 'at the server', description: app.seen.join(', ') || 'nothing' },
        );
      expect(tries.read).toBeNull();
      expect(await jobs(request)).toEqual([]);
    } finally {
      await stop();
    }
  });
}

/** Runs in the attacker's page: three ways to POST a tile job, and one read. */
async function attack({ api, library, body }: { api: string; library: string; body: string }) {
  const settle = (p: Promise<unknown>) =>
    p.then(
      () => 'sent',
      () => 'blocked',
    );
  // A "simple" request: no preflight, the response is opaque to the page.
  const noCors = await settle(
    fetch(api, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'content-type': 'text/plain' },
      body,
    }),
  );
  // Needs a preflight, which the server never grants.
  const json = await settle(
    fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
  );
  // The classic JSON-by-form trick: a text/plain form whose one field spells out JSON.
  const frame = document.createElement('iframe');
  frame.name = 'sink';
  document.body.append(frame);
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = api;
  form.enctype = 'text/plain';
  form.target = 'sink';
  const input = document.createElement('input');
  input.name = body.slice(0, -1) + ',"x":"';
  input.value = '"}';
  form.append(input);
  document.body.append(form);
  const formLoaded = new Promise<string>((r) => {
    frame.onload = () => r('loaded');
    setTimeout(() => r('no load'), 5_000);
  });
  form.submit();
  const formPost = await formLoaded;
  // Reading the library cross-site: the response carries no CORS header.
  const read: unknown = await fetch(library).then(
    (r) => r.json(),
    () => null,
  );
  return { noCors, json, formPost, read };
}

test('a rebinding hostname pointed at 127.0.0.1 is refused', async ({ page, request }) => {
  const rebound = `http://${REBIND_HOST}:${app.port}`;
  const res = await page.goto(`${rebound}/api/health`);
  expect(res?.status()).toBe(403);

  // Same origin as far as the browser knows, so nothing stops these but the server.
  const statuses = await page.evaluate(
    async ({ rebound, body }) => {
      const post = await fetch(`${rebound}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      const library = await fetch(`${rebound}/api/library`);
      return { post: post.status, library: library.status };
    },
    { rebound, body: JSON.stringify(TILE_JOB) },
  );
  expect(statuses).toEqual({ post: 403, library: 403 });
  expect(await jobs(request)).toEqual([]);
});

test("the app's own page starts a tile job", async ({ page, request }) => {
  await page.goto(`${app.origin}/api/health`);
  const status = await page.evaluate(
    async ({ body }) =>
      (
        await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
      ).status,
    { body: JSON.stringify(TILE_JOB) },
  );
  expect(status).toBe(202);
  expect(await jobs(request)).toHaveLength(1);
});
