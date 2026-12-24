/**
 * tour.json → wallpapper.json, time-of-day mode, in tour order.
 * Format: docs/design.md, "Export", and docs/research/wallpapper.md.
 */
import { primaryFrame } from './frames.ts';
import { validateTour } from './rules.ts';
import { resolveTimes } from './time.ts';
import type { Frame, Output, TourIssue } from './types.ts';

export interface WallpapperEntry {
  fileName: string;
  isPrimary: boolean;
  isForLight: boolean;
  isForDark: boolean;
  time: string;
}

/** Thrown when a tour has errors that block export. */
export class TourInvalidError extends Error {
  readonly issues: TourIssue[];
  constructor(issues: TourIssue[]) {
    super(`tour has ${issues.length} error(s): ${issues.map((i) => i.code).join(', ')}`);
    this.name = 'TourInvalidError';
    this.issues = issues;
  }
}

/** The exported file name of a frame. Ids never change, so reordering keeps file names. */
export function frameFileName(frame: Pick<Frame, 'id'>, output: Pick<Output, 'format'>): string {
  return `${frame.id}.${output.format}`;
}

/**
 * Builds wallpapper's input from a parsed tour.json. Frames without a time get their spread
 * time, and the first frame is primary if none is marked. Light and dark are always false:
 * appearance mode is a v1 non-goal, and wallpapper then uses the primary frame for both.
 */
export function toWallpapper(data: unknown): WallpapperEntry[] {
  const { tour, issues } = validateTour(data);
  const errors = issues.filter((i) => i.severity === 'error');
  if (!tour || errors.length > 0) throw new TourInvalidError(errors);

  const times = resolveTimes(tour.frames);
  const primary = primaryFrame(tour.frames);
  return tour.frames.map((f, i) => ({
    fileName: frameFileName(f, tour.output),
    isPrimary: f === primary,
    isForLight: false,
    isForDark: false,
    time: times[i]!,
  }));
}

/** wallpapper.json text: two-space indent, trailing newline. */
export function serializeWallpapper(entries: WallpapperEntry[]): string {
  return `${JSON.stringify(entries, null, 2)}\n`;
}
