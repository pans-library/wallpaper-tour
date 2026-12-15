/**
 * Tile caches over HTTP.
 *   GET /tiles/<cache>/image.dzi, /tiles/<cache>/image_files/<level>/<col>_<row>.jpeg
 *     Plain files with an ETag, which is how OpenSeadragon loads a pyramid. Only finished caches
 *     are served: a folder needs its manifest, and the tiler's `.tmp-*` folders are never asked
 *     for by name.
 *   GET /api/caches
 *     Every cache in `tiles/` with its state (ready, stale, source changed, source missing or
 *     half-written), what differs, and its size: what the cache panel shows, and where it
 *     offers a rebuild (a tile job, POST /api/jobs). Jobs' `.tmp-*` folders are left out.
 *   DELETE /api/caches/<cache>
 *     Clears one cache: 200 { name, bytes }, 404 if there is none, 409 { error, running } while
 *     a tile job may be writing it. Only `tiles/` is touched, never the source.
 *
 * A rebuild swaps a cache with two renames: the old folder is moved aside, the new one is moved
 * in, then the old one is removed. Each file is opened before anything is read from it, from
 * the cache's folder, else the folder moved aside, else the cache's folder again (by then the
 * new one is in), and is sent from that open file. So a viewer panning during a rebuild gets
 * every tile, old or new, and never a header from one file with the bytes of another.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { open, readdir, type FileHandle } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import type { JobInfo } from '../shared/jobs.ts';
import { cacheName, cacheStatus, isAsideOf } from '../shared/tiles/cache.ts';
import { clearCache, isCacheName } from '../shared/tiles/clear.ts';
import { listCaches } from '../shared/tiles/inventory.ts';
import { resolveInWorkspace, type Workspace } from '../shared/workspace.ts';
import type { JobRunner } from './job-runner.ts';
import { dziUrl } from './library.ts';

const TYPES: Record<string, string> = {
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
};

export function tileRoutes(app: FastifyInstance, workspace: Workspace, runner: JobRunner) {
  app.get('/tiles/*', async (req, reply) => {
    const parts = (req.params as { '*': string })['*'].split('/');
    // A cache name and a file inside it; no `.`/`..`, dotfiles or `.tmp-*` folders anywhere.
    const safe = parts.every((p) => p !== '' && !p.startsWith('.') && !/[\\\0]/.test(p));
    const file = safe && parts.length >= 2 ? await openTile(workspace, parts) : null;
    if (!file) return reply.code(404).send({ error: 'not-found' });
    return sendFile(req, reply, file, parts.at(-1)!);
  });

  app.get('/api/caches', async () => ({
    // A job's `.tmp-*` folder isn't a cache, so it doesn't count towards the caches' size. The
    // absolute folder path stays on the server.
    caches: (await listCaches(workspace))
      .filter((c) => !c.name.startsWith('.tmp-'))
      .map((c) => ({
        name: c.name,
        state: c.state,
        reasons: c.reasons,
        bytes: c.bytes,
        manifest: c.manifest,
        dzi: c.manifest ? dziUrl(c.name) : null,
      })),
  }));

  app.delete<{ Params: { name: string } }>('/api/caches/:name', async (req, reply) => {
    const { name } = req.params;
    if (!isCacheName(name)) return reply.code(404).send({ error: 'not-found' });
    const bytes = (await listCaches(workspace)).find((c) => c.name === name)?.bytes ?? 0;
    const job = runner.running;
    const jobCache = job ? await tileJobCache(workspace, job) : null;
    // Busy if the job measured above writes this cache, or if another job has started since.
    const busy = () => {
      const now = runner.running;
      if (!now) return false;
      return now !== job || jobCache === undefined || jobCache === name;
    };
    const result = await clearCache(workspace, name, busy);
    if (result === 'busy') {
      return reply.code(409).send({ error: 'job-running', running: runner.running });
    }
    if (result === 'missing') return reply.code(404).send({ error: 'not-found' });
    return { name, bytes };
  });
}

/**
 * The cache a running job writes: null for a job that writes no cache, undefined when the
 * source can't be read (then it might be any cache).
 */
async function tileJobCache(ws: Workspace, job: JobInfo): Promise<string | null | undefined> {
  if (job.kind !== 'tile') return null;
  const source = (job.params as { source: string }).source;
  const file = resolveInWorkspace(ws, source);
  if (!file) return undefined;
  try {
    // Sources are far past sharp's default pixel limit; metadata reads only the header.
    const { width, height } = await sharp(file, { limitInputPixels: false }).metadata();
    return width && height ? cacheName(source, width, height) : undefined;
  } catch {
    return undefined;
  }
}

/** Opens `<cache>/<path…>` from the cache, or from the folder a rebuild has just moved aside. */
async function openTile(ws: Workspace, [name, ...path]: string[]): Promise<FileHandle | null> {
  const live = join(ws.tiles, name!);
  const first = await openIn(live, path);
  if (first) return first;
  // Missing from the cache: either it never existed, or a swap is between its two renames.
  const folders = await readdir(ws.tiles).catch(() => []);
  for (const aside of folders.filter((f) => isAsideOf(f, name!))) {
    const file = await openIn(join(ws.tiles, aside), path);
    if (file) return file;
  }
  // The folder moved aside is removed only after the new cache is in place.
  return openIn(live, path);
}

/** Opens a file in a finished cache folder; null if there's no such file there. */
async function openIn(dir: string, path: string[]): Promise<FileHandle | null> {
  if ((await cacheStatus(dir)) !== 'ready') return null;
  let file: FileHandle;
  try {
    file = await open(join(dir, ...path), 'r');
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) {
      return null;
    }
    throw err;
  }
  if ((await file.stat()).isFile()) return file;
  await file.close();
  return null;
}

/** Sends an open file, or 304 when the browser's copy is current. Closes the file. */
async function sendFile(req: FastifyRequest, reply: FastifyReply, file: FileHandle, name: string) {
  const stat = await file.stat();
  // The same ETag @fastify/static gives, so browsers' cached tiles stay valid across versions.
  const etag = `W/"${stat.size.toString(16)}-${stat.mtime.getTime().toString(16)}"`;
  const lastModified = stat.mtime.toUTCString();
  reply
    .header('cache-control', 'public, max-age=0')
    .header('last-modified', lastModified)
    .header('etag', etag);
  if (notModified(req, etag, lastModified)) {
    await file.close();
    return reply.code(304).send();
  }
  reply
    .type(TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream')
    .header('content-length', stat.size);
  return reply.send(file.createReadStream());
}

function notModified(req: FastifyRequest, etag: string, lastModified: string): boolean {
  const noneMatch = req.headers['if-none-match'];
  if (noneMatch) {
    const weak = (tag: string) => tag.trim().replace(/^W\//, '');
    return noneMatch.split(',').some((tag) => tag.trim() === '*' || weak(tag) === weak(etag));
  }
  const since = Date.parse(req.headers['if-modified-since'] ?? '');
  return !Number.isNaN(since) && Date.parse(lastModified) <= since;
}
