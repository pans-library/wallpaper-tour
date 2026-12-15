import { describe, expect, it } from 'vitest';
import { createI18n } from '../../src/shared/i18n.ts';
import { OUTPUT_PRESETS } from '../../src/shared/tour/presets.ts';

describe('i18n', () => {
  it('resolves keys from locales/en.json', async () => {
    const i18n = await createI18n('en');
    expect(i18n.t('app.title')).toBe('Wallpaper Tour');
  });

  it('falls back to English for other locales', async () => {
    const i18n = await createI18n('fr-FR');
    expect(i18n.t('app.title')).toBe('Wallpaper Tour');
  });

  // The size panel builds each label's key from the preset id, so the type checker can't
  // see a missing one.
  it('has a label for every output size preset', async () => {
    const i18n = await createI18n('en');
    for (const { id } of OUTPUT_PRESETS) {
      const key = `editor.size.preset.${id}`;
      expect(i18n.t(key), key).not.toBe(key);
    }
  });
});
