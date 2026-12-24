/**
 * A Playwright fixture that runs the real app on its own temporary workspace, so tests never
 * share state with each other or with `./workspace`.
 *
 * The app gets a real port, picked before it starts (see ./port.ts): the request guard only
 * accepts changes from the origin the app was built for, so a page that POSTs needs that
 * origin to be right.
 * The web app itself comes from `dist/web`, which the config's webServer builds first.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import { buildTileCache } from '../../../src/jobs/tile.ts';
import { buildApp, HOST, type AppOptions } from '../../../src/server/app.ts';
import { DEFAULT_DISCONNECT_TIMEOUT_MS } from '../../../src/shared/connection.ts';
import { MANIFEST_FILE } from '../../../src/shared/tiles/cache.ts';
import type { TileManifest } from '../../../src/shared/tiles/manifest.ts';
import {
  ensureWorkspace,
  resolveWorkspace,
  type Workspace,
} from '../../../src/shared/workspace.ts';
import { createTour } from '../../../src/shared/tour/store.ts';
import type { Tour } from '../../../src/shared/tour/types.ts';
import { makeSourceImage } from '../../helpers/source-image.ts';
import { listenOnFreePort } from './port.ts';

export interface AppFixture {
  origin: string;
  workspace: Workspace;
  /** Writes a generated gradient source at `sources/<folder>/source.<format>`; returns its path. */
  addSource(folder: string, width: number, height: number): Promise<string>;
  /** Writes `sources/<folder>/source.tif` holding text, not an image; returns its path. */
  addUnreadableSource(folder: string): Promise<string>;
  /**
   * Builds a tile cache for a source in the workspace. `as` then edits its manifest the way a
   * real change would leave it: `stale` as if built with another libvips, `source-changed` as
   * if the source file had since been replaced.
   */
  tile(sourcePath: string, options?: { as?: 'stale' | 'source-changed' }): Promise<void>;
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
  /**
   * Export folders the app was asked to show. The test app records them rather than opening
   * Finder on the machine running the tests.
   */
  revealed: string[];
  /** A tiled gradient source with a tour on it, ready for the editor; returns the tour's slug. */
  tourOn(folder: string, width: number, height: number, tour?: Partial<Tour>): Promise<string>;
}

export const test = base.extend<{
  app: AppFixture;
  jobs: AppOptions['jobs'];
  disconnectTimeoutMs: number;
}>({
  /** How long pages wait before saying they are disconnected; tests of that make it short. */
  disconnectTimeoutMs: [DEFAULT_DISCONNECT_TIMEOUT_MS, { option: true }],
  /** Job runner settings for the app, e.g. a stand-in worker: `test.use({ jobs: { … } })`. */
  jobs: [{}, { option: true }],
  app: async ({ jobs, disconnectTimeoutMs }, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'wt-e2e-'));
    const workspace = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(workspace);
    const revealed: string[] = [];
    const build = (port: number) =>
      buildApp({
        workspace,
        port,
        logger: false,
        disconnectTimeoutMs,
        reveal: async (folder) => void revealed.push(folder),
        ...(jobs ? { jobs } : {}),
      });
    // The first start picks the port; later starts keep it, since pages hold its origin.
    const first = await listenOnFreePort(HOST, build);
    const port = first.port;
    let app: FastifyInstance | null = first.app;
    const start = async () => {
      if (app) return;
      app = build(port);
      await app.listen({ host: HOST, port });
    };
    const stop = async () => {
      const running = app;
      app = null;
      await running?.close();
    };
    try {
      await use({
        origin: `http://${HOST}:${port}`,
        workspace,
        revealed,
        async addSource(folder, width, height) {
          const target = join(workspace.sources, folder);
          await mkdir(target, { recursive: true });
          await makeSourceImage(target, width, height, 'tif');
          return `sources/${folder}/source.tif`;
        },
        async addUnreadableSource(folder) {
          const target = join(workspace.sources, folder);
          await mkdir(target, { recursive: true });
          await writeFile(join(target, 'source.tif'), 'not an image');
          return `sources/${folder}/source.tif`;
        },
        async tile(sourcePath, { as } = {}) {
          const { dir } = await buildTileCache({ workspace, sourcePath });
          if (!as) return;
          const file = join(dir, MANIFEST_FILE);
          const m = JSON.parse(await readFile(file, 'utf8')) as TileManifest;
          const edited =
            as === 'stale'
              ? { ...m, versions: { ...m.versions, vips: '0.0.1' } }
              : { ...m, source: { ...m.source, fileSize: m.source.fileSize + 1 } };
          await writeFile(file, JSON.stringify(edited));
        },
        stop,
        start,
        async restart() {
          await stop();
          await start();
        },
        async tourOn(folder, width, height, tour = {}) {
          const path = await this.addSource(folder, width, height);
          await this.tile(path);
          const created = await createTour(workspace, {
            schemaVersion: 1,
            name: `${folder} tour`,
            source: { path, width, height },
            output: { width: 5120, height: 2880, format: 'png' },
            mode: 'time',
            frames: [],
            ...tour,
          });
          return created.slug;
        },
      });
    } finally {
      await stop();
      await rm(dir, { recursive: true, force: true });
    }
  },
});

export { expect } from '@playwright/test';
