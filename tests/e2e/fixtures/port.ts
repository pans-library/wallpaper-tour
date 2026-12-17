/**
 * Starts an app on a port nobody else holds, for tests that run many apps at once.
 *
 * The app has to be built for its port before it listens: the request guard only accepts
 * changes from the origin the app was built for, so `port: 0` won't do. The port is found by
 * listening on port 0 and closing again, but with tests in parallel another worker can take it
 * between that close and the app's own `listen`. When that happens the app is thrown away and
 * the whole thing tried again on a new port.
 */
import { createServer } from 'node:net';
import type { FastifyInstance } from 'fastify';

const ATTEMPTS = 5;

/** A port that was free a moment ago: another process may take it before it is used. */
async function freePort(host: string): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (!address || typeof address !== 'object') throw new Error('no port');
  return address.port;
}

/** Builds an app for a free port with `build` and starts it there; returns both. */
export async function listenOnFreePort(
  host: string,
  build: (port: number) => FastifyInstance,
): Promise<{ app: FastifyInstance; port: number }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort(host);
    const app = build(port);
    try {
      await app.listen({ host, port });
      return { app, port };
    } catch (error) {
      await app.close();
      const taken = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (!taken || attempt === ATTEMPTS) throw error;
    }
  }
}
