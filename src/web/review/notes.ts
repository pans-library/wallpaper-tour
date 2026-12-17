/**
 * Guidance notes over the storyboard: frames sharing an hour and tours past the recommended
 * frame count (Dynamic wallpaper only, since stills have no schedule), and outputs or exports
 * far above a standard size (both views). Notes never block anything, and each can be
 * dismissed. A dismissed note stays away for this tour until what it says changes: a different
 * frame count, hour or size brings it back.
 */
import { formatBytes } from '../../shared/format.ts';
import { sizeIssues } from '../../shared/tour/guidance.ts';
import { timeIssues } from '../../shared/tour/time.ts';
import type { Tour, TourIssue } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';

const PREFIX = 'wallpaper-tour:review-dismissed:';

/** What a note says, as a key: the same warning about the same frames and figures. */
export function noteKey(issue: TourIssue): string {
  return JSON.stringify([issue.code, issue.frameIds ?? [], issue.params ?? {}]);
}

function readDismissed(slug: string): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFIX + slug) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(slug: string, keys: Set<string>) {
  try {
    localStorage.setItem(PREFIX + slug, JSON.stringify([...keys]));
  } catch {
    // Storage blocked: dismissed notes come back on the next visit.
  }
}

/** The guidance for a tour in the given view. */
export function guidance(tour: Tour, dynamic: boolean): TourIssue[] {
  return [...(dynamic ? timeIssues(tour) : []), ...sizeIssues(tour)];
}

/** The note's text: `tour.issue.<code>`, with sizes formatted for the reader. */
function message(i18n: I18n, issue: TourIssue): string {
  const p = issue.params ?? {};
  const size = (bytes: unknown) => formatBytes(Number(bytes), i18n.language);
  if (issue.code === 'largeOutput') {
    return i18n.t('tour.issue.largeOutput', { ...p, size: size(p.frameBytes) });
  }
  if (issue.code === 'largeExport')
    return i18n.t('tour.issue.largeExport', { size: size(p.bytes) });
  return i18n.t(`tour.issue.${issue.code}`, p);
}

export function guidanceNotes(i18n: I18n, slug: string) {
  const list = h.ul({ class: 'review-notes', 'aria-label': i18n.t('review.notes') });
  const dismissed = readDismissed(slug);
  let shown: TourIssue[] = [];

  function render(issues: TourIssue[]) {
    shown = issues.filter((i) => !dismissed.has(noteKey(i)));
    list.hidden = shown.length === 0;
    list.replaceChildren(
      ...shown.map((issue) =>
        h.li(
          { class: 'review-note', role: 'status', 'data-code': issue.code },
          h.span({}, message(i18n, issue)),
          h.button(
            {
              class: 'link-button',
              type: 'button',
              on: {
                click: () => {
                  dismissed.add(noteKey(issue));
                  writeDismissed(slug, dismissed);
                  render(shown);
                },
              },
            },
            i18n.t('review.dismiss'),
          ),
        ),
      ),
    );
  }

  return { element: list, render };
}
