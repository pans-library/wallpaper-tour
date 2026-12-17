import { ApiError } from '../api.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import { topbar } from './topbar.ts';

interface Where {
  root: HTMLElement;
  i18n: I18n;
}

/** A page in place of a screen that can't open: what went wrong, an optional fix, the way back. */
export function problemPage(
  { root, i18n }: Where,
  title: string,
  body: string,
  action?: Node | null,
) {
  root.append(
    topbar(i18n, { back: true }),
    h.main(
      { class: 'page' },
      h.h1({}, title),
      h.p({ class: 'lead' }, body),
      h.div(
        { class: 'actions' },
        action ?? null,
        h.a({ class: 'button button-quiet', href: '#/' }, i18n.t('shell.back')),
      ),
    ),
  );
}

/** The page for a tour that didn't load: missing from the workspace, or the server failed. */
export function tourProblem(where: Where, slug: string, err: unknown) {
  const { i18n } = where;
  if (err instanceof ApiError && err.status === 404) {
    problemPage(where, i18n.t('tour.notFound.title'), i18n.t('tour.notFound.body', { slug }));
  } else {
    problemPage(
      where,
      i18n.t('tour.loadFailed.title'),
      i18n.t('tour.loadFailed.body', { message: (err as Error).message }),
    );
  }
}
