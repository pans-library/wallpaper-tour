/**
 * Time assignment, from docs/design.md, "Time assignment".
 * "Spread" places frames evenly across the day from 00:00, rounded to the hour. Times set
 * by hand may use minutes (wallpapper keeps minutes and drops seconds). Frames without a
 * time are backfilled with their spread time on export.
 */
import type { Frame, Tour, TourIssue } from './types.ts';

/** Above this, macOS may not show every frame (unverified; guidance, never a limit). */
export const RECOMMENDED_MAX_FRAMES = 24;

const pad = (n: number) => String(n).padStart(2, '0');

/** Formats hours and minutes as wallpapper's HH:MM:SS, seconds always 00. */
export function formatTime(hour: number, minute = 0): string {
  return `${pad(hour)}:${pad(minute)}:00`;
}

/** Even spread of `count` frames across the day from 00:00, each rounded to the hour. */
export function spreadTimes(count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    // Clamp so a late frame never rounds up to 24:00 and wraps before the first one.
    formatTime(Math.min(23, Math.round((i * 24) / count))),
  );
}

/**
 * Reads a hand-entered time: `H:MM`, `HH:MM` or `HH:MM:SS`. Returns it as `HH:MM:00`
 * (seconds are dropped, as wallpapper does), or `null` if it isn't a time of day.
 */
export function parseTime(input: string): string | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(input);
  if (!m) return null;
  const [hour, minute, second] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  return formatTime(hour, minute);
}

/** Each frame's time in tour order: its own if set, otherwise its spread time. */
export function resolveTimes(frames: readonly Pick<Frame, 'time'>[]): string[] {
  const spread = spreadTimes(frames.length);
  return frames.map((f, i) => f.time ?? spread[i]!);
}

/** The "Spread" action: a copy of the tour with every frame's time replaced by the spread. */
export function withSpreadTimes(tour: Tour): Tour {
  const spread = spreadTimes(tour.frames.length);
  return { ...tour, frames: tour.frames.map((f, i) => ({ ...f, time: spread[i]! })) };
}

/** What "Spread" would do to one frame's time. */
export interface SpreadChange {
  id: string;
  /** The time the frame has now: its own, or its spread time if it has none. */
  from: string;
  /** Its time after Spread. */
  to: string;
  /**
   * Whether `from` was set by hand. tour.json doesn't record who set a time, so a time counts
   * as hand-set when the frame has one that isn't its spread time: a time Spread itself wrote
   * still matches, unless frames were added, removed or reordered since.
   */
  wasSet: boolean;
}

/** Per frame, in tour order, what "Spread" would change, so a dialog can ask first. */
export function spreadChanges(frames: readonly Pick<Frame, 'id' | 'time'>[]): SpreadChange[] {
  const spread = spreadTimes(frames.length);
  const now = resolveTimes(frames);
  return frames.map((f, i) => ({
    id: f.id,
    from: now[i]!,
    to: spread[i]!,
    wasSet: f.time !== undefined && f.time !== spread[i],
  }));
}

/** Guidance warnings: frames sharing an hour, and tours over the recommended frame count. */
export function timeIssues(tour: Tour): TourIssue[] {
  const issues: TourIssue[] = [];
  const times = resolveTimes(tour.frames);

  const byHour = new Map<number, string[]>();
  tour.frames.forEach((f, i) => {
    const hour = Number(times[i]!.slice(0, 2));
    byHour.set(hour, [...(byHour.get(hour) ?? []), f.id]);
  });
  for (const [hour, ids] of [...byHour].sort(([a], [b]) => a - b)) {
    if (ids.length > 1) {
      issues.push({
        severity: 'warning',
        code: 'sameHour',
        frameIds: ids,
        params: { hour: formatTime(hour).slice(0, 5), count: ids.length },
      });
    }
  }

  if (tour.frames.length > RECOMMENDED_MAX_FRAMES) {
    issues.push({
      severity: 'warning',
      code: 'manyFrames',
      params: { count: tour.frames.length, max: RECOMMENDED_MAX_FRAMES },
    });
  }
  return issues;
}
