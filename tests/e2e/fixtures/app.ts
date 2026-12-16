/**
 * A Playwright fixture that runs the real app on its own temporary workspace, so tests never
 * share state with each other or with `./workspace`.
 *
 * The app gets a real port, picked before it starts: the request guard only accepts changes
 * from the origin the app was built for, so a page that POSTs needs that origin to be right.
 * The web app itself comes from `dist/web`, which the config's webServer builds first.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import { buildTileCache } from '../../../src/jobs/tile.ts';
import { buildApp, HOST, type AppOptions } from '../../../src/server/app.ts';
import {
  ensureWorkspace,
  resolveWorkspace,
  type Workspace,
} from '../../../src/shared/workspace.ts';
import { makeSourceImage } from '../../helpers/source-image.ts';

export interface AppFixture {
  origin: string;
  workspace: Workspace;
  /** Writes a generated gradient source at `sources/<folder>/source.<format>`; returns its path. */
  addSource(folder: string, width: number, height: number): Promise<string>;
  /** Builds a tile cache for a source in the workspace. */
  tile(sourcePath: string): Promise<void>;
  /**
   * Stops the server, as if it had been quit: requests are refused until `start`. A running
   * job stops with it. Does nothing if it is already stopped.
   */
  stop(): Promise<void>;
  /**
   * Starts a new server on the same port and workspace. Does nothing if one is running. The
   * job list starts empty, as after a real restart.
   */
  start(): Promise<void>;
  /** `stop` then `start`. */
  restart(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, HOST, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

export const test = base.extend<{ app: AppFixture; jobs: AppOptions['jobs'] }>({
  /** Job runner settings for the app, e.g. a stand-in worker: `test.use({ jobs: { … } })`. */
  jobs: [{}, { option: true }],
  app: async ({ jobs }, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'wt-e2e-'));
    const workspace = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(workspace);
    const port = await freePort();
    let app: FastifyInstance | null = null;
    const start = async () => {
      if (app) return;
      app = buildApp({ workspace, port, logger: false, ...(jobs ? { jobs } : {}) });
      await app.listen({ host: HOST, port });
    };
    const stop = async () => {
      const running = app;
      app = null;
      await running?.close();
    };
    await start();
    try {
      await use({
        origin: `http://${HOST}:${port}`,
        workspace,
        async addSource(folder, width, height) {
          const target = join(workspace.sources, folder);
          await mkdir(target, { recursive: true });
          await makeSourceImage(target, width, height, 'tif');
          return `sources/${folder}/source.tif`;
        },
        async tile(sourcePath) {
          await buildTileCache({ workspace, sourcePath });
        },
        stop,
        start,
        async restart() {
          await stop();
          await start();
        },
      });
    } finally {
      await stop();
      await rm(dir, { recursive: true, force: true });
    }
  },
});

export { expect } from '@playwright/test';
