import type { Screens } from '../app.ts';
import { topbar } from '../components/topbar.ts';
import { h } from '../dom.ts';

/** Screen 2: the Library. For now the app's name and purpose; the sources table comes next. */
export const library: Screens['library'] = ({ root, i18n }) => {
  root.append(
    topbar(i18n),
    h.main(
      { class: 'page' },
      h.h1({}, i18n.t('app.title')),
      h.p({ class: 'lead' }, i18n.t('app.tagline')),
    ),
  );
};
