import { readdirSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const root = resolve(import.meta.dirname, '../..');

/** `npm run dev` serves the page's source files itself and passes the API and tiles to the app. */
describe('the dev server', () => {
  let server: ViteDevServer;
  let origin: string;
  /** Stands in for the app: answers every request with its path. */
  let app: Server;

  beforeAll(async () => {
    app = createHttpServer((req, res) => res.end(`app: ${req.url}`));
    await new Promise<void>((done) => app.listen(0, '127.0.0.1', done));
    vi.stubEnv('PORT', String((app.address() as AddressInfo).port));
    server = await createServer({
      configFile: resolve(root, 'vite.config.ts'),
      logLevel: 'silent',
      // Any free port, so that a dev server already running is left alone.
      server: { port: 0, strictPort: false, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    await server.listen();
    origin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await server.close();
    app.close();
  });

  it.each(['/api/health', '/tiles/frame_1-source-600x400/image.dzi'])(
    'passes %s on to the app',
    async (path) => {
      expect(await (await fetch(origin + path)).text()).toBe(`app: ${path}`);
    },
  );

  it("serves the page's own modules, whatever they are called", async () => {
    const files = readdirSync(resolve(root, 'src/web'), { recursive: true, encoding: 'utf8' });
    const modules = files.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
    expect(modules).toContain('api.ts');
    for (const file of modules) {
      const res = await fetch(`${origin}/${file}`);
      expect(res.headers.get('content-type'), file).toContain('text/javascript');
      await res.body?.cancel();
    }
  });
});
