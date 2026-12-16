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
   * Stops the server and starts a new one on the same port and workspace, as if it had been
   * stopped and started again. Running jobs and the job list do not survive it.
   */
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
    const start = async () => {
      const app = buildApp({ workspace, port, logger: false, ...(jobs ? { jobs } : {}) });
      await app.listen({ host: HOST, port });
      return app;
    };
    let app = await start();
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
        async restart() {
          await app.close();
          app = await start();
        },
      });
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
});

export { expect } from '@playwright/test';
