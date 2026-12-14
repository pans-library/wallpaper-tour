/**
 * Steadies a job's "time left" for display. The job's own estimate comes from its rate so far
 * and can swing (an export once went from 20 s to 66 s between two frames), so each new
 * estimate is blended with the previous one counted down by the time since.
 */
export interface EtaState {
  seconds: number;
  /** When `seconds` was computed, in milliseconds (any clock, as long as it's the same one). */
  at: number;
}

/** How much of a new estimate is taken at once. */
const WEIGHT = 0.3;

export function smoothEta(
  previous: EtaState | null,
  estimate: number | null,
  now: number,
): EtaState | null {
  if (estimate === null) return previous;
  if (!previous) return { seconds: estimate, at: now };
  const counted = Math.max(0, previous.seconds - (now - previous.at) / 1000);
  return { seconds: counted + WEIGHT * (estimate - counted), at: now };
}
