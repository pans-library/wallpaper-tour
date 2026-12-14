import i18next from 'i18next';
import ICU from 'i18next-icu';
import en from '../../locales/en.json' with { type: 'json' };

export const resources = { en: { translation: en } } as const;

/** Creates an i18next instance with ICU message format and the bundled locales. */
export async function createI18n(lng = 'en') {
  const instance = i18next.createInstance();
  await instance.use(ICU).init({ lng, fallbackLng: 'en', resources, returnNull: false });
  return instance;
}
