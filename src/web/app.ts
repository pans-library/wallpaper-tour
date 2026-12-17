/**
 * The app shell: one screen at a time in `#app`, chosen by the URL hash.
 *
 * Each screen is a function that draws into an empty root. Leaving a screen aborts its
 * `signal`, which is how screens drop their listeners, requests, viewers and event streams:
 * pass it to `addEventListener` and `fetch`, or listen for its `abort` event.
 */
import type { createI18n } from '../shared/i18n.ts';
import { parseHash, toHash, type Route, type ScreenName } from './routes.ts';
import { clearShownStrings } from './shown-strings.ts';

export type I18n = Awaited<ReturnType<typeof createI18n>>;

declare global {
  /**
   * What the open screen exposes on `window.wallpaperTour`, for tests and the browser console.
   * Each screen adds its own entry by merging into this interface.
   */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface WallpaperTourHandles {}
  interface Window {
    wallpaperTour?: WallpaperTourHandles;
  }
}

export interface ScreenContext<R extends Route = Route> {
  root: HTMLElement;
  i18n: I18n;
  route: R;
  /** Goes to another screen. `replace` swaps the history entry instead of adding one. */
  go(route: Route, options?: { replace?: boolean }): void;
  /** Aborted when the user leaves this screen. */
  signal: AbortSignal;
}

export type Screens = {
  [N in ScreenName]: (ctx: ScreenContext<Extract<Route, { screen: N }>>) => void | Promise<void>;
};

export function startApp(root: HTMLElement, i18n: I18n, screens: Screens): void {
  let current: AbortController | null = null;

  const go = (route: Route, { replace = false } = {}) => {
    const hash = toHash(route);
    if (replace) history.replaceState(null, '', hash);
    else if (location.hash !== hash) history.pushState(null, '', hash);
    show();
  };

  const show = () => {
    const route = parseHash(location.hash);
    // Unknown addresses land on the Library; make the address bar say so.
    const canonical = toHash(route);
    if (location.hash !== canonical) history.replaceState(null, '', canonical);

    current?.abort();
    const controller = new AbortController();
    current = controller;
    root.replaceChildren();
    root.dataset.screen = route.screen;
    clearShownStrings();
    document.title = i18n.t('app.title');
    const screen = screens[route.screen] as (ctx: ScreenContext) => void | Promise<void>;
    Promise.resolve(screen({ root, i18n, route, go, signal: controller.signal })).catch(
      (err: unknown) => {
        if (controller.signal.aborted) return;
        console.error(err);
      },
    );
  };

  addEventListener('popstate', show);
  addEventListener('hashchange', show);
  show();
}
