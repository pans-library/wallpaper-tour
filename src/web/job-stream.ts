/**
 * Follows a job's progress over the server's event stream (`GET /api/jobs/:id/events`).
 *
 * The server sends named `job` events, the first being the job's current state, and closes the
 * stream when the job ends. EventSource reconnects on its own after any close, so the stream is
 * closed here as soon as a final state arrives; otherwise it would keep reconnecting every few
 * seconds and replaying the final state.
 */
import type { JobInfo } from '../shared/jobs.ts';

export interface FollowOptions {
  signal: AbortSignal;
  onUpdate(job: JobInfo): void;
  /** The stream failed for good, for example because the server restarted and forgot the job. */
  onLost(): void;
}

export function followJob(id: string, { signal, onUpdate, onLost }: FollowOptions): void {
  if (signal.aborted) return;
  const events = new EventSource(`/api/jobs/${encodeURIComponent(id)}/events`);
  const close = () => events.close();
  signal.addEventListener('abort', close, { once: true });
  events.addEventListener('job', (event) => {
    const job = JSON.parse((event as MessageEvent<string>).data) as JobInfo;
    if (job.state !== 'running') {
      close();
      signal.removeEventListener('abort', close);
    }
    onUpdate(job);
  });
  events.addEventListener('error', () => {
    // CONNECTING means EventSource is retrying by itself; CLOSED means it has given up.
    if (events.readyState === EventSource.CLOSED && !signal.aborted) onLost();
  });
}
