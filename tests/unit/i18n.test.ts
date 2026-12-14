import { describe, expect, it } from 'vitest';
import { createI18n } from '../../src/shared/i18n.ts';

describe('i18n', () => {
  it('resolves keys from locales/en.json', async () => {
    const i18n = await createI18n('en');
    expect(i18n.t('app.title')).toBe('Wallpaper Tour');
  });

  it('falls back to English for other locales', async () => {
    const i18n = await createI18n('fr-FR');
    expect(i18n.t('app.title')).toBe('Wallpaper Tour');
  });
});
