/**
 * Rules from docs/design.md, "Data contract", that JSON Schema can't express.
 * Errors block export; warnings are guidance only.
 */
import { schemaIssues } from './schema.ts';
import { timeIssues } from './time.ts';
import type { Output, Rect, Tour, TourIssue } from './types.ts';

/**
 * How far rect.h may drift from the output's aspect ratio, in source pixels, before a warning.
 * Not a block: changing the output size can put every frame off-ratio at once, and stills
 * exports don't care.
 */
export const ASPECT_TOLERANCE_PX = 1;

/** The rect height that keeps a crop of width `w` at the output's aspect ratio. */
export function heightForWidth(w: number, output: Pick<Output, 'width' | 'height'>): number {
  return Math.round((w * output.height) / output.width);
}

/** Source pixels per output pixel. Below 1.0 the crop is enlarged. */
export function scaleOf(rect: Pick<Rect, 'w'>, output: Pick<Output, 'width'>): number {
  return rect.w / output.width;
}

/** Rule checks for a tour that already matches the schema shape. */
export function ruleIssues(tour: Tour): TourIssue[] {
  const issues: TourIssue[] = [];
  const { output, source, frames } = tour;

  // Not in the schema, so tours being built can be saved; both block export.
  if (frames.length === 0) {
    issues.push({ severity: 'error', code: 'noFrames' });
  }
  const primaries = frames.filter((f) => f.isPrimary === true).map((f) => f.id);
  if (frames.length > 0 && primaries.length !== 1) {
    issues.push({
      severity: 'error',
      code: 'primaryCount',
      frameIds: primaries,
      params: { count: primaries.length },
    });
  }

  const seen = new Map<string, number>();
  for (const f of frames) seen.set(f.id, (seen.get(f.id) ?? 0) + 1);
  for (const [id, n] of seen) {
    if (n > 1)
      issues.push({ severity: 'error', code: 'duplicateId', frameIds: [id], params: { id } });
  }

  for (const f of frames) {
    const { x, y, w, h } = f.rect;
    const expected = (w * output.height) / output.width;
    if (Math.abs(h - expected) > ASPECT_TOLERANCE_PX) {
      issues.push({
        severity: 'warning',
        code: 'aspect',
        frameIds: [f.id],
        params: { w, h, outW: output.width, outH: output.height },
      });
    }
    if (x + w > source.width || y + h > source.height) {
      issues.push({ severity: 'error', code: 'outsideSource', frameIds: [f.id] });
    }
    const scale = scaleOf(f.rect, output);
    if (scale < 1) {
      issues.push({
        severity: 'warning',
        code: 'enlarged',
        frameIds: [f.id],
        params: { scale: Math.round(scale * 100) / 100 },
      });
    }
  }

  return issues;
}

/** Validates parsed tour.json: schema first, then the rules and the time warnings. */
export function validateTour(data: unknown): { tour?: Tour; issues: TourIssue[]; ok: boolean } {
  const fromSchema = schemaIssues(data);
  if (fromSchema.length > 0) return { issues: fromSchema, ok: false };
  const tour = data as Tour;
  const issues = [...ruleIssues(tour), ...timeIssues(tour)];
  return { tour, issues, ok: !issues.some((i) => i.severity === 'error') };
}
