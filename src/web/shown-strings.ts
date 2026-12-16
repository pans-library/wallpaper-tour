/**
 * The message keys the current screen has asked for, kept only when a browser is under test
 * automation (`navigator.webdriver`). The e2e screenshots read them, so a PR that edits a string
 * can point at the screenshots that show it (tests/e2e/fixtures/screen.ts, scripts/screens.ts).
 *
 * A key counts once `t()` is called for it, wherever the text goes: page text, `title`,
 * `aria-*`, the document title. Keys from states the screen has passed through count too, until
 * the next screen starts.
 */
import type { I18n } from './app.ts';

/** Where the tests read the keys from. */
export const SHOWN_STRINGS = '__shownStrings';

declare global {
  interface Window {
    [SHOWN_STRINGS]?: Set<string>;
  }
}

/** Starts recording keys, under test automation only. */
export function recordShownStrings(i18n: I18n): void {
  if (!navigator.webdriver) return;
  const keys = new Set<string>();
  window[SHOWN_STRINGS] = keys;
  // i18next types `t` as a branded overload set; the wrapper only passes its arguments through.
  const t = i18n.t.bind(i18n) as unknown as (...args: unknown[]) => unknown;
  const recording = (key: unknown, ...rest: unknown[]) => {
    for (const k of Array.isArray(key) ? key : [key]) if (typeof k === 'string') keys.add(k);
    return t(key, ...rest);
  };
  i18n.t = recording as unknown as typeof i18n.t;
}

/** Forgets the keys recorded so far: a new screen is about to draw. */
export function clearShownStrings(): void {
  window[SHOWN_STRINGS]?.clear();
}
