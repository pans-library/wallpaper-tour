/**
 * The server's JSON API, for the screens. Requests take the screen's AbortSignal, so leaving a
 * screen cancels what it was waiting for.
 */
import type { JobInfo } from '../shared/jobs.ts';
import type { LoadedTour } from '../shared/tour/store.ts';
import type { Tour } from '../shared/tour/types.ts';

/**
 * A response other than 2xx, or one whose body isn't JSON. `body` is the parsed JSON error, when
 * there was one.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === 'string' ? body.error : `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
}

export async function api<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const { body, method = body === undefined ? 'GET' : 'POST', signal, headers = {} } = options;
  const init: RequestInit = {
    method,
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  if (signal) init.signal = signal;
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed: unknown = {};
  try {
    if (text) parsed = JSON.parse(text);
  } catch {
    // Not from this server's API (a proxy's error page, say): the parser's own message would
    // quote the body at the user, so say only what came back.
    throw new ApiError(res.status, {});
  }
  if (!res.ok) throw new ApiError(res.status, parsed as Record<string, unknown>);
  return parsed as T;
}

// Response shapes. Type-only imports: nothing from the server's modules reaches the bundle.

export type { LibrarySource } from '../server/library.ts';
export type { TourSummary } from '../shared/tour/store.ts';
export type { LoadedTour };
export type { JobInfo };

export interface WorkspaceInfo {
  path: string;
  freeBytes: number | null;
}

export interface CacheInfo {
  name: string;
  state: string;
  bytes: number;
  dzi: string | null;
}

export interface JobList {
  running: JobInfo | null;
  jobs: JobInfo[];
}

/** POST /api/tours: creates a tour; the server picks its folder name from the name. */
export function createTour(tour: Tour, signal?: AbortSignal) {
  return api<LoadedTour>('/api/tours', {
    body: tour,
    ...(signal ? { signal } : {}),
  });
}

/** DELETE /api/caches/<name>: clears one tile cache; 409 while a tile job writes it. */
export function clearCache(name: string, signal?: AbortSignal) {
  return api<{ name: string; bytes: number }>(`/api/caches/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    ...(signal ? { signal } : {}),
  });
}
