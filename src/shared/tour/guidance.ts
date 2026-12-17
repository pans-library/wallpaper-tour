/**
 * Size guidance for the review page, from docs/design.md, "Review and export": an output far
 * above a standard display, or an export estimated at several gigabytes, gets a note giving the
 * size and suggesting a smaller output. People are free to build big; the note points out the
 * disk and time cost. Warnings only, never blocks.
 */
import { estimateExport } from '../estimates.ts';
import type { Tour, TourIssue } from './types.ts';

/** "6K": past this many pixels on the output's long side, the note appears. */
export const LARGE_OUTPUT_PX = 6144;

/** "Several GB": an export estimated above this, in bytes, gets the note. */
export const LARGE_EXPORT_BYTES = 2e9;

/**
 * `largeOutput` when the output is past 6K on its long side, `largeExport` when the stills are
 * estimated above LARGE_EXPORT_BYTES. Sizes are raw numbers; the page formats them.
 */
export function sizeIssues(tour: Pick<Tour, 'output' | 'frames'>): TourIssue[] {
  const issues: TourIssue[] = [];
  const { width, height } = tour.output;
  if (Math.max(width, height) > LARGE_OUTPUT_PX) {
    issues.push({
      severity: 'warning',
      code: 'largeOutput',
      params: { width, height, frameBytes: estimateExport(tour.output, 1) },
    });
  }
  const bytes = estimateExport(tour.output, tour.frames.length);
  if (bytes > LARGE_EXPORT_BYTES) {
    issues.push({ severity: 'warning', code: 'largeExport', params: { bytes } });
  }
  return issues;
}
