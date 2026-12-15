/**
 * Tile job: cuts a source into a Deep Zoom (DZI) pyramid of JPEG tiles, once.
 * See docs/design.md, "Tile cache as a separate build step".
 *
 * libvips streams the source in strips. The pyramid is written to a temporary folder under
 * `tiles/`, the manifest last, and the folder is renamed into place, so a cache folder with a
 * manifest is always complete. The job runner (through src/jobs/worker.ts) and the tile CLI
 * (src/jobs/tile-cli.ts) both call `buildTileCache`, so the app and the command build caches
 * the same way.
 */
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import {
  asideDir,
  cacheDir,
  cacheName,
  DZI_FILE,
  MANIFEST_FILE,
  TILES_FOLDER,
  tempCacheDir,
} from '../shared/tiles/cache.ts';
import { TILE_SETTINGS, type TileManifest, type TileSettings } from '../shared/tiles/manifest.ts';
import { currentTileVersions } from '../shared/tiles/check.ts';
import { resolveInWorkspace, type Workspace } from '../shared/workspace.ts';

export interface TileProgress {
  /** Tiles written so far. */
  done: number;
  /** Tiles the finished pyramid holds. */
  total: number;
}

export interface TileJobOptions {
  workspace: Workspace;
  /** Workspace-relative, e.g. `sources/orion-nebula/Full-Res-For-Print.tif`. */
  sourcePath: string;
  onProgress?: (progress: TileProgress) => void;
  /** How often to count written tiles. */
  progressIntervalMs?: number;
  /**
   * Called with the temporary folder as soon as it exists, so whoever stops this process
   * part-way (the job runner) can remove it. libvips can't be interrupted from inside the
   * process: it recreates its output folder and carries on.
   */
  onTempDir?: (dir: string) => void;
  /**
   * Tile settings; today's (`TILE_SETTINGS`) unless given. A cache built with other settings
   * counts as stale. Used to measure the effect of a settings change.
   */
  settings?: TileSettings;
}

export interface TileJobResult {
  dir: string;
  manifest: TileManifest;
}

/** Thrown for a source the job can't use. `code` is stable for the API and CLI. */
export class TileJobError extends Error {
  readonly code: 'outside-workspace' | 'not-found' | 'unreadable';
  constructor(code: TileJobError['code'], message: string) {
    super(message);
    this.name = 'TileJobError';
    this.code = code;
  }
}

/** Width and height of each pyramid level, smallest (level 0, 1 × 1) to full size. */
export function pyramidLevels(width: number, height: number): { width: number; height: number }[] {
  const top = Math.ceil(Math.log2(Math.max(width, height)));
  const levels = [];
  for (let level = 0; level <= top; level++) {
    const scale = 2 ** (top - level);
    levels.push({ width: Math.ceil(width / scale), height: Math.ceil(height / scale) });
  }
  return levels;
}

/** How many tiles a finished pyramid holds. */
export function tileCount(width: number, height: number, tileSize = TILE_SETTINGS.size): number {
  return pyramidLevels(width, height).reduce(
    (n, l) => n + Math.ceil(l.width / tileSize) * Math.ceil(l.height / tileSize),
    0,
  );
}

/** Builds (or rebuilds) the tile cache for one source. */
export async function buildTileCache(options: TileJobOptions): Promise<TileJobResult> {
  const { workspace: ws, sourcePath, onProgress, onTempDir, progressIntervalMs = 1000 } = options;
  const settings: TileSettings = options.settings ?? TILE_SETTINGS;

  const file = resolveInWorkspace(ws, sourcePath);
  if (!file) throw new TileJobError('outside-workspace', `${sourcePath} is outside the workspace`);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new TileJobError('not-found', `${sourcePath} not found`);

  const open = () => sharp(file, { limitInputPixels: false, sequentialRead: true });
  const meta = await open()
    .metadata()
    .catch((err: Error) => {
      throw new TileJobError('unreadable', `${sourcePath}: ${err.message}`);
    });
  if (!meta.width || !meta.height) {
    throw new TileJobError('unreadable', `${sourcePath}: no pixel size`);
  }
  const { width, height } = meta;

  const total = tileCount(width, height, settings.size);
  const name = cacheName(sourcePath, width, height);
  const finalDir = cacheDir(ws, sourcePath, width, height);
  const tmpDir = tempCacheDir(ws, name);
  await mkdir(tmpDir, { recursive: true });
  onTempDir?.(tmpDir);

  const startedAt = new Date();
  let timer: NodeJS.Timeout | undefined;
  try {
    if (onProgress) {
      onProgress({ done: 0, total });
      timer = setInterval(() => {
        void countFiles(join(tmpDir, TILES_FOLDER)).then((done) =>
          onProgress({ done: Math.min(done, total), total }),
        );
      }, progressIntervalMs);
    }

    // `<dir>/image.dz` makes libvips write image.dzi and image_files/.
    await open()
      .jpeg({ quality: settings.quality })
      .tile({ size: settings.size, overlap: settings.overlap, layout: 'dz' })
      .toFile(join(tmpDir, DZI_FILE.replace(/\.dzi$/, '.dz')));

    clearInterval(timer);
    const { bytes, files } = await folderSize(tmpDir);
    const finishedAt = new Date();
    const manifest: TileManifest = {
      manifestVersion: 1,
      source: {
        path: sourcePath,
        fileSize: info.size,
        modified: info.mtime.toISOString(),
        width,
        height,
      },
      tiles: settings,
      versions: currentTileVersions(),
      build: {
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        seconds: (finishedAt.getTime() - startedAt.getTime()) / 1000,
        bytes,
        files,
        tiles: total,
        // maxRSS is in kilobytes. In a job's own child process, this is the build's peak.
        peakMemoryBytes: process.resourceUsage().maxRSS * 1024,
      },
    };
    await writeFile(join(tmpDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);

    // Swap into place. An old cache is moved aside first and removed after. Between the two
    // renames there is no cache at `finalDir`: the tile route serves the one moved aside then.
    const oldDir = asideDir(tmpDir);
    const hadOld = await rename(finalDir, oldDir).then(
      () => true,
      () => false,
    );
    await rename(tmpDir, finalDir);
    if (hadOld) await rm(oldDir, { recursive: true, force: true });

    onProgress?.({ done: total, total });
    return { dir: finalDir, manifest };
  } catch (err) {
    clearInterval(timer);
    await rm(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

async function countFiles(dir: string): Promise<number> {
  let n = 0;
  const levels = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const level of levels) {
    if (level.isDirectory()) n += (await readdir(join(dir, level.name)).catch(() => [])).length;
  }
  return n;
}

async function folderSize(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    bytes += (await stat(join(entry.parentPath, entry.name))).size;
    files++;
  }
  return { bytes, files };
}
