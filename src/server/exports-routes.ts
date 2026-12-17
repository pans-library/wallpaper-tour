/**
 * Export folders.
 *   POST /api/exports/:slug/reveal → 204 once Finder shows `exports/<slug>/` | 404 no export
 *                                    yet | 501 where there's no Finder to show it in
 *
 * The browser can't open a folder on disk, so the export dialog's "Show export folder" asks the
 * server, which runs on the same Mac.
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { isSlug } from '../shared/tour/store.ts';
import type { Workspace } from '../shared/workspace.ts';

/** Shows a folder to the user; rejects with RevealUnsupportedError where it can't. */
export type Reveal = (dir: string) => Promise<void>;

export class RevealUnsupportedError extends Error {}

/** Finder, through `open`. The app is laptop-only, on a Mac; elsewhere it says so. */
export const revealInFinder: Reveal = async (dir) => {
  if (process.platform !== 'darwin') throw new RevealUnsupportedError(process.platform);
  await promisify(execFile)('open', [dir]);
};

export function exportRoutes(app: FastifyInstance, workspace: Workspace, reveal: Reveal) {
  app.post<{ Params: { slug: string } }>('/api/exports/:slug/reveal', async (req, reply) => {
    const { slug } = req.params;
    const dir = join(workspace.exports, slug);
    if (!isSlug(slug) || !(await stat(dir).catch(() => null))?.isDirectory()) {
      return reply.code(404).send({ error: 'not-found' });
    }
    try {
      await reveal(dir);
    } catch (err) {
      if (err instanceof RevealUnsupportedError) {
        return reply.code(501).send({ error: 'unsupported' });
      }
      throw err;
    }
    return reply.code(204).send();
  });
}
