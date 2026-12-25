/**
 * The job runner: starts each tile or export job as a child process running the same code as
 * the CLI, one at a time, and passes its progress on to listeners (the SSE stream).
 * See docs/design.md, "Job runner and the user workflow".
 *
 * A second job while one runs is refused (`JobBusyError`, 409 in the API), with the running
 * job in the answer so the UI can show it. Refusing keeps the runner simple and leaves no hidden
 * backlog; queueing jobs first-in, first-out is left for later.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JobError, JobInfo, JobKind, JobParams, WorkerMessage } from '../shared/jobs.ts';
import { workerEnv } from '../shared/settings.ts';
import type { Workspace } from '../shared/workspace.ts';

const WORKER = fileURLToPath(new URL('../jobs/worker.ts', import.meta.url));

/** Finished jobs kept for GET /api/jobs. */
const HISTORY = 20;

/** How long a cancelled worker gets to exit before it's killed outright, by default. */
const KILL_AFTER_MS = 10_000;

export class JobBusyError extends Error {
  readonly running: JobInfo;
  constructor(running: JobInfo) {
    super(`job ${running.id} is still running`);
    this.name = 'JobBusyError';
    this.running = running;
  }
}

export interface JobRunnerOptions {
  workspace: Workspace;
  /** Least time between progress events for one job. The tile job screen asks for about 1 s. */
  progressThrottleMs?: number;
  /** How often the worker counts its progress. */
  workerProgressMs?: number;
  /** Worker script; tests swap in their own. */
  workerPath?: string;
  /** More environment for the worker; tests use it to script a stand-in worker. */
  workerEnv?: Record<string, string>;
  /** How long a cancelled worker gets to exit before it's killed outright. */
  killAfterMs?: number;
}

/**
 * Emits `update` with a `JobInfo` whenever a job starts, makes progress (throttled) or ends.
 * A job stopped part-way (cancelled or crashed) has its temporary folder removed before it ends.
 */
export class JobRunner extends EventEmitter<{ update: [JobInfo] }> {
  readonly #workspace: Workspace;
  readonly #throttleMs: number;
  readonly #workerProgressMs: number;
  readonly #workerPath: string;
  readonly #workerEnv: Record<string, string>;
  readonly #killAfterMs: number;
  readonly #jobs = new Map<string, JobInfo>();
  #current: {
    info: JobInfo;
    child: ChildProcess;
    lastEmit: number;
    started: number;
    /** The worker's temporary output, once it reports one. */
    tempDir: string | null;
  } | null = null;

  constructor(options: JobRunnerOptions) {
    super();
    this.#workspace = options.workspace;
    this.#throttleMs = options.progressThrottleMs ?? 1000;
    this.#workerProgressMs = options.workerProgressMs ?? 1000;
    this.#workerPath = options.workerPath ?? WORKER;
    this.#workerEnv = options.workerEnv ?? {};
    this.#killAfterMs = options.killAfterMs ?? KILL_AFTER_MS;
  }

  /** The running job, if any. */
  get running(): JobInfo | null {
    return this.#current?.info ?? null;
  }

  get(id: string): JobInfo | null {
    return this.#jobs.get(id) ?? null;
  }

  /** Newest first. */
  list(): JobInfo[] {
    return [...this.#jobs.values()].reverse();
  }

  /** Starts a job, or throws `JobBusyError` if one is running. */
  start<K extends JobKind>(kind: K, params: JobParams[K]): JobInfo {
    if (this.#current) throw new JobBusyError(this.#current.info);

    const info: JobInfo = {
      id: randomUUID(),
      kind,
      params,
      state: 'running',
      progress: null,
      result: null,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    const child = fork(this.#workerPath, [kind, JSON.stringify(params)], {
      env: {
        ...process.env,
        ...this.#workerEnv,
        ...workerEnv(this.#workspace, this.#workerProgressMs),
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      serialization: 'json',
    });
    const current = {
      info,
      child,
      lastEmit: 0,
      started: Date.now(),
      tempDir: null as string | null,
    };
    this.#current = current;
    this.#remember(info);

    child.on('message', (m: WorkerMessage) => this.#onMessage(info, m));
    child.on('error', (err) =>
      this.#finish(info, 'failed', null, { code: 'spawn', message: err.message }),
    );
    child.on('exit', async (code, signal) => {
      if (info.state !== 'running') return;
      // Stopped part-way: remove what it was writing before reporting the end. Its process is
      // gone, so libvips can't refill the folder.
      if (current.tempDir) await this.#removeTemp(current.tempDir);
      if (this.#cancelling.has(info.id)) this.#finish(info, 'cancelled', null, null);
      else
        this.#finish(info, 'failed', null, {
          code: 'crashed',
          message: `worker exited (${signal ?? `code ${code}`}) without a result`,
        });
    });

    this.emit('update', info);
    return info;
  }

  readonly #cancelling = new Set<string>();

  /** Stops the running job. Returns false if `id` isn't running. */
  cancel(id: string): boolean {
    if (this.#current?.info.id !== id) return false;
    this.#cancelling.add(id);
    const { child } = this.#current;
    child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), this.#killAfterMs);
    child.once('exit', () => clearTimeout(kill));
    return true;
  }

  /** Stops any running job; for server shutdown. */
  async close(): Promise<void> {
    const current = this.#current;
    if (!current) return;
    const exited = new Promise((resolve) => current.child.once('exit', resolve));
    this.cancel(current.info.id);
    await exited;
  }

  #onMessage(info: JobInfo, m: WorkerMessage) {
    if (info.state !== 'running') return;
    if (m.type === 'temp') {
      if (this.#current?.info === info) this.#current.tempDir = m.dir;
    } else if (m.type === 'progress') {
      const current = this.#current!;
      const elapsed = (Date.now() - current.started) / 1000;
      info.progress = {
        done: m.done,
        total: m.total,
        etaSeconds: m.done > 0 ? (elapsed * (m.total - m.done)) / m.done : null,
      };
      const now = Date.now();
      // Always pass on the first and last counts; throttle the rest.
      if (now - current.lastEmit >= this.#throttleMs || m.done === 0 || m.done === m.total) {
        current.lastEmit = now;
        this.emit('update', info);
      }
    } else if (m.type === 'done') {
      this.#finish(info, 'done', m.result, null);
    } else if (m.type === 'error') {
      this.#finish(info, 'failed', null, m.error);
    }
    // Anything else is Node's own: a server run by `node --watch` passes the watching on to its
    // workers, which then also report each module they load.
  }

  #finish(info: JobInfo, state: JobInfo['state'], result: unknown, error: JobError | null) {
    if (info.state !== 'running') return;
    info.state = state;
    info.result = result;
    info.error = error;
    info.finishedAt = new Date().toISOString();
    if (state === 'done' && info.progress) {
      info.progress = { ...info.progress, done: info.progress.total, etaSeconds: 0 };
    }
    this.#cancelling.delete(info.id);
    if (this.#current?.info === info) this.#current = null;
    this.emit('update', info);
  }

  /** Only ever a `.tmp-*` folder directly inside the workspace's `tiles/` or `exports/`. */
  async #removeTemp(dir: string) {
    const parent = dirname(dir);
    const inJobFolder = parent === this.#workspace.tiles || parent === this.#workspace.exports;
    if (!inJobFolder || !basename(dir).startsWith('.tmp-')) return;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  #remember(info: JobInfo) {
    this.#jobs.set(info.id, info);
    for (const [id, job] of this.#jobs) {
      if (this.#jobs.size <= HISTORY) break;
      if (job.state !== 'running') this.#jobs.delete(id);
    }
  }
}
