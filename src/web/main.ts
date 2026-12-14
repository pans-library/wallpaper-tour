import { createI18n } from '../shared/i18n.ts';

const i18n = await createI18n(navigator.language);
const root = document.querySelector<HTMLElement>('#app');

if (root) {
  const title = document.createElement('h1');
  title.textContent = i18n.t('app.title');
  const tagline = document.createElement('p');
  tagline.textContent = i18n.t('app.tagline');
  root.replaceChildren(title, tagline);
  document.title = i18n.t('app.title');
}
