/**
 * The notice every screen shares for a server that can't be reached. It says the page is trying
 * again by itself, so nobody refreshes a page that still works (with the server stopped, a
 * refresh would lose it), and has a button for those who would rather not wait.
 *
 * It is a popover, so it also shows above an open dialog. A modal dialog makes everything
 * outside it inert, so while one is open the notice moves inside it to keep its button working.
 */
import type { I18n } from '../app.ts';
import type { Connection } from '../connection.ts';
import { h } from '../dom.ts';

/** `data-state` on the notice, which the styles read. */
const DISCONNECTED = 'disconnected';
const CONNECTED = 'connected';
/** Shown and hidden from here only, never by a click elsewhere. */
const POPOVER = 'manual';

/** How long "Reconnected" stays. */
const RECONNECTED_MS = 3000;
/** A refused check fails at once; the button shows it is trying for at least this long. */
const TRYING_MS = 800;
/** How often the notice checks it is still inside the dialog on top. */
const PLACE_MS = 250;

export function connectionNotice(i18n: I18n, connection: Connection): void {
  const t = (key: string, values = {}) => i18n.t(`shell.connection.${key}`, values);
  const tryNow = h.button({ class: 'button button-quiet', type: 'button' }, t('tryNow'));
  const lost = [
    h.span({ class: 'connection-spinner', 'aria-hidden': 'true' }),
    h.div(
      { class: 'connection-text' },
      h.p(
        { class: 'connection-title' },
        t('title'),
        h.span({ class: 'connection-trying' }, t('trying')),
      ),
      h.p({}, t('body', { address: location.host })),
    ),
    tryNow,
  ];
  const notice = h.div({ class: 'connection', role: 'alert', popover: POPOVER });
  let placing: ReturnType<typeof setInterval> | undefined;
  let hiding: ReturnType<typeof setTimeout> | undefined;

  const place = () => {
    const host = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body;
    if (notice.parentElement === host) return;
    const focused = notice.contains(document.activeElement);
    host.append(notice);
    notice.showPopover();
    if (focused) tryNow.focus();
  };

  tryNow.addEventListener('click', async () => {
    tryNow.disabled = true;
    tryNow.textContent = t('tryingNow');
    await Promise.all([connection.check(), new Promise((r) => setTimeout(r, TRYING_MS))]);
    tryNow.disabled = false;
    tryNow.textContent = t('tryNow');
  });

  connection.onChange((connected) => {
    clearTimeout(hiding);
    notice.dataset.state = connected ? CONNECTED : DISCONNECTED;
    notice.replaceChildren(
      ...(connected ? [h.p({ class: 'connection-title' }, t('reconnected'))] : lost),
    );
    place();
    placing ??= setInterval(place, PLACE_MS);
    if (!connected) return;
    hiding = setTimeout(() => {
      clearInterval(placing);
      placing = undefined;
      notice.remove();
    }, RECONNECTED_MS);
  });
}
