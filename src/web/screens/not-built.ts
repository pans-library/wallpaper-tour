import type { ScreenContext } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';

/** Stands in for a screen whose route exists but whose page lands in a later version. */
export function notBuilt({ root, i18n }: ScreenContext): void {
  root.append(
    topbar(i18n, { back: true }),
    h.main(
      { class: 'page' },
      h.h1({}, i18n.t('shell.notBuilt.title')),
      h.p({ class: 'lead' }, i18n.t('shell.notBuilt.body')),
      h.p({}, h.a({ class: 'button', href: '#/' }, i18n.t('shell.back'))),
    ),
  );
}
