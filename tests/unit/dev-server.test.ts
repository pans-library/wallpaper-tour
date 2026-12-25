import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');

/** `npm run dev` serves the page's source files itself and passes only the API to the app. */
describe('the dev server', () => {
  let server: ViteDevServer;
  let origin: string;

  beforeAll(async () => {
    server = await createServer({
      configFile: resolve(root, 'vite.config.ts'),
      logLevel: 'silent',
      // Any free port, so that a dev server already running is left alone.
      server: { port: 0, strictPort: false, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterAll(() => server.close());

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
