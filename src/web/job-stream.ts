/**
 * Follows a job's progress over the server's event stream (`GET /api/jobs/:id/events`).
 *
 * The server sends named `job` events, the first being the job's current state, and closes the
 * stream when the job ends. EventSource reconnects on its own after any close, so the stream is
 * closed here as soon as a final state arrives; otherwise it would keep reconnecting every few
 * seconds and replaying the final state.
 */
import type { JobInfo } from '../shared/jobs.ts';
import { connection } from './connection.ts';

export interface FollowOptions {
  signal: AbortSignal;
  onUpdate(job: JobInfo): void;
  /** The stream failed for good, for example because the server restarted and forgot the job. */
  onLost(): void;
}

export function followJob(id: string, { signal, onUpdate, onLost }: FollowOptions): void {
  if (signal.aborted) return;
  let events: EventSource;
  let silence: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    clearTimeout(silence);
    events.close();
    signal.removeEventListener('abort', stop);
  };
  /**
   * The server sends a heartbeat when it has no news, so a stream silent past the timeout is a
   * dead one, however quiet the job. If the server does answer elsewhere, open a new stream; if
   * not, the page already says so, and the browser is retrying.
   */
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      if (connection.connected) {
        events.close();
        open();
      } else heard();
    }, connection.timeoutMs);
  };
  const open = () => {
    events = new EventSource(`/api/jobs/${encodeURIComponent(id)}/events`);
    heard();
    events.addEventListener('heartbeat', heard);
    events.addEventListener('job', (event) => {
      heard();
      const job = JSON.parse((event as MessageEvent<string>).data) as JobInfo;
      if (job.state !== 'running') stop();
      onUpdate(job);
    });
    events.addEventListener('error', () => {
      // CONNECTING means EventSource is retrying by itself; CLOSED means it has given up.
      if (events.readyState !== EventSource.CLOSED || signal.aborted) return;
      stop();
      onLost();
    });
  };
  open();
  signal.addEventListener('abort', stop, { once: true });
}
