/**
 * The dialog for a tour's image credit and the page the image comes from. Both go in tour.json,
 * and from there into every exported PNG and CREDITS.txt. Either can be left empty.
 */
import { webAddress, withCredit } from '../../shared/tour/credit.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { TourSession } from '../editor/session.ts';

export interface CreditDialogOptions {
  i18n: I18n;
  session: TourSession;
  /** Where the dialog goes in the page. */
  root: HTMLElement;
  signal: AbortSignal;
  /** The credit or the link changed. */
  onSaved?(): void;
}

const LINK_ERROR_ID = 'credit-link-error';

export function creditDialog({ i18n, session, root, signal, onSaved }: CreditDialogOptions) {
  const { credit: oldCredit = '', url: oldUrl = '' } = session.tour.source;
  const credit = h.input({ type: 'text', value: oldCredit, 'aria-describedby': 'credit-hint' });
  const link = h.input({
    type: 'text',
    inputmode: 'url',
    value: oldUrl,
    'aria-describedby': LINK_ERROR_ID,
  });
  const linkError = h.p({ id: LINK_ERROR_ID, class: 'error', role: 'alert' });

  const save = (e: Event) => {
    e.preventDefault();
    const text = link.value.trim();
    const url = text ? webAddress(text) : '';
    if (url === null) {
      link.setAttribute('aria-invalid', 'true');
      linkError.textContent = i18n.t('review.creditDialog.linkInvalid');
      link.focus();
      return;
    }
    const line = credit.value.trim();
    dialog.close();
    if (line === oldCredit && url === oldUrl) return;
    session.change((tour) => withCredit(tour, line, url));
    onSaved?.();
  };

  const dialog = h.dialog(
    {
      class: 'dialog credit-dialog',
      'aria-labelledby': 'credit-title',
      on: { close: () => dialog.remove() },
    },
    h.h2({ id: 'credit-title' }, i18n.t('review.creditDialog.title')),
    h.form(
      { on: { submit: save } },
      h.label({}, i18n.t('review.creditDialog.credit'), credit),
      h.p({ id: 'credit-hint', class: 'hint' }, i18n.t('review.creditDialog.creditHint')),
      h.label({}, i18n.t('review.creditDialog.link'), link),
      linkError,
      h.div(
        { class: 'dialog-actions' },
        h.button(
          { class: 'button button-quiet', type: 'button', on: { click: () => dialog.close() } },
          i18n.t('review.creditDialog.cancel'),
        ),
        h.button({ class: 'button', type: 'submit' }, i18n.t('review.creditDialog.save')),
      ),
    ),
  );
  signal.addEventListener('abort', () => dialog.close(), { once: true });
  root.append(dialog);
  dialog.showModal();
  credit.focus();
}
