/**
 * A job's child process. The server's job runner forks this file with the job's kind and
 * parameters; it runs the same code as the CLI, reports over IPC and exits, freeing its memory.
 *   node src/jobs/worker.ts <kind> <params-json>
 * WORKSPACE says which workspace; WT_PROGRESS_MS how often to report progress.
 * Cancelling is SIGTERM's default: the process ends at once, libvips with it, and the runner
 * removes the temporary folder this reported.
 */
import { basename } from 'node:path';
import type { JobKind, JobParams, WorkerMessage } from '../shared/jobs.ts';
import { resolveWorkspace } from '../shared/workspace.ts';
import { exportTour, ExportJobError } from './export.ts';
import { buildTileCache, TileJobError } from './tile.ts';

function send(message: WorkerMessage): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) {
      console.log(JSON.stringify(message));
      resolve();
    } else process.send(message, undefined, {}, () => resolve());
  });
}

async function run(kind: JobKind, params: unknown): Promise<unknown> {
  const workspace = resolveWorkspace();
  const progressIntervalMs = Number(process.env.WT_PROGRESS_MS ?? 1000);
  switch (kind) {
    case 'tile': {
      const { source } = params as JobParams['tile'];
      const { dir, manifest } = await buildTileCache({
        workspace,
        sourcePath: source,
        progressIntervalMs,
        onTempDir: (dir) => void send({ type: 'temp', dir }),
        onProgress: ({ done, total }) => void send({ type: 'progress', done, total }),
      });
      return { cache: basename(dir), manifest };
    }
    case 'export': {
      const { tour, fingerprints } = params as JobParams['export'];
      const { dir, manifest, tourUpdated } = await exportTour({
        workspace,
        slug: tour,
        fingerprints,
        onTempDir: (dir) => void send({ type: 'temp', dir }),
        onProgress: ({ done, total }) => void send({ type: 'progress', done, total }),
      });
      return { folder: basename(dir), manifest, tourUpdated };
    }
    default:
      throw new Error(`unknown job kind: ${String(kind)}`);
  }
}

const [kind, json] = process.argv.slice(2);
try {
  const result = await run(kind as JobKind, JSON.parse(json ?? '{}'));
  await send({ type: 'done', result });
} catch (err) {
  const e = err as Error;
  const known = err instanceof TileJobError || err instanceof ExportJobError;
  await send({
    type: 'error',
    error: {
      code: known ? err.code : 'failed',
      message: e.message,
      ...(err instanceof ExportJobError && err.issues.length > 0 ? { issues: err.issues } : {}),
    },
  });
  process.exitCode = 1;
}
process.disconnect?.();
