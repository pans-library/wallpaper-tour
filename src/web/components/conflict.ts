import type { LoadedTour } from '../api.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { TourSession } from '../editor/session.ts';

/**
 * Shown when a save was refused because the file changed since this tab loaded it. Saving stops
 * until the user picks a side: keep this tab's tour, or `loadSaved` (the screen opens again on
 * the file as it is on disk).
 */
export function conflictBanner(
  i18n: I18n,
  session: TourSession,
  loadSaved: () => void,
): HTMLElement {
  const banner = h.div({ class: 'island conflict', role: 'alertdialog', hidden: true });
  session.on('conflict', (current: LoadedTour) => {
    banner.replaceChildren(
      h.p({ class: 'conflict-title' }, i18n.t('editor.conflict.title')),
      h.p({}, i18n.t('editor.conflict.body')),
      h.div(
        { class: 'actions' },
        h.button(
          {
            class: 'button',
            type: 'button',
            on: {
              click: () => {
                banner.hidden = true;
                void session.keepMine(current);
              },
            },
          },
          i18n.t('editor.conflict.keepMine'),
        ),
        h.button(
          { class: 'button button-quiet', type: 'button', on: { click: loadSaved } },
          i18n.t('editor.conflict.loadSaved'),
        ),
      ),
    );
    banner.setAttribute('aria-label', i18n.t('editor.conflict.title'));
    banner.hidden = false;
  });
  return banner;
}
