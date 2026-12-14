import type { I18n } from '../app.ts';
import { h, type Child } from '../dom.ts';
import { toHash } from '../routes.ts';

/** The bar across the top of the page screens: an optional back link, the app name, details. */
export function topbar(i18n: I18n, { back = false, details = [] as Child[] } = {}) {
  return h.header(
    { class: 'topbar' },
    // The arrow itself is drawn by CSS; the link is named for screen readers.
    back &&
      h.a({
        class: 'back',
        href: toHash({ screen: 'library' }),
        'aria-label': i18n.t('shell.back'),
      }),
    h.span({ class: 'topbar-name' }, i18n.t('app.title')),
    ...details.map((d) => h.span({ class: 'topbar-detail' }, d)),
  );
}
