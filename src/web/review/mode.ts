/**
 * The review page's output view: "Stills only" (the default, since building a HEIC needs macOS
 * and wallpapper) or "Dynamic wallpaper", which shows timing, the primary frame and Spread.
 *
 * It's a view, not part of tour.json: every tour is in time mode, and a tour that never had
 * times set still exports as an even spread. The choice is kept per tour in localStorage, so a
 * refresh or a trip to the editor comes back to it.
 */
export type ReviewMode = 'stills' | 'dynamic';

export const STILLS: ReviewMode = 'stills';
export const DYNAMIC: ReviewMode = 'dynamic';

const PREFIX = 'wallpaper-tour:review-mode:';

export function readMode(slug: string): ReviewMode {
  try {
    return localStorage.getItem(PREFIX + slug) === DYNAMIC ? DYNAMIC : STILLS;
  } catch {
    return STILLS;
  }
}

export function writeMode(slug: string, mode: ReviewMode): void {
  try {
    if (mode === STILLS) localStorage.removeItem(PREFIX + slug);
    else localStorage.setItem(PREFIX + slug, mode);
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
}
