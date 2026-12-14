/**
 * Jobs: what the browser, the server's job runner and the worker process exchange.
 * See docs/design.md, "Job runner and the user workflow".
 */

export type JobKind = 'tile' | 'export';

export interface TileJobParams {
  /** Workspace-relative source path. */
  source: string;
}

export interface ExportJobParams {
  /** The tour's folder under `tours/`. */
  tour: string;
  /** Hash the source and every frame, and record the hashes. */
  fingerprints: boolean;
}

export interface JobParams {
  tile: TileJobParams;
  export: ExportJobParams;
}

export type JobState = 'running' | 'done' | 'failed' | 'cancelled';

export interface JobProgress {
  done: number;
  total: number;
  /** Estimated seconds left, from the rate so far. Null until there's a rate. */
  etaSeconds: number | null;
}

export interface JobError {
  /** Stable code, e.g. `not-found`, `unreadable`, `blocked`, `crashed`. */
  code: string;
  message: string;
  /** For an export blocked by the tour's own errors: those errors. */
  issues?: { severity: 'error' | 'warning'; code: string; frameIds?: string[] }[];
}

/** A job as the API and the progress stream report it. */
export interface JobInfo {
  id: string;
  kind: JobKind;
  params: JobParams[JobKind];
  state: JobState;
  progress: JobProgress | null;
  /** The job's result once done: for a tile job, the cache name and its manifest. */
  result: unknown;
  error: JobError | null;
  startedAt: string;
  finishedAt: string | null;
}

/** Messages from a worker process to the runner, over IPC. */
export type WorkerMessage =
  /** Where the job writes until it finishes; the runner removes it if the job is stopped. */
  | { type: 'temp'; dir: string }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; result: unknown }
  | { type: 'error'; error: JobError };
