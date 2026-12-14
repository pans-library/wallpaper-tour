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
  await send({
    type: 'error',
    error: { code: err instanceof TileJobError ? err.code : 'failed', message: e.message },
  });
  process.exitCode = 1;
}
process.disconnect?.();
