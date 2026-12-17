import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import i18next from 'eslint-plugin-i18next';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'playwright-report/', 'test-results/', 'screens/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  {
    // Every user-facing string lives in locales/en.json. See docs/design.md,
    // "Interface text and localization".
    files: ['src/web/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'all',
          // DOM plumbing is not user-facing text.
          callees: {
            exclude: [
              'i18n(ext)?',
              't',
              'require',
              'addEventListener',
              'removeEventListener',
              // OpenSeadragon's events, by name.
              '(add|addOnce|remove)Handler',
              'postMessage',
              'getElementById',
              'dispatch',
              'commit',
              'includes',
              'indexOf',
              'endsWith',
              'startsWith',
              'querySelector(All)?',
              'createElement(NS)?',
              'getContext',
              'closest',
              'matches',
              '(get|set|remove|has|toggle)Attribute',
              'classList\\.(add|remove|toggle|contains)',
              // The JSON API client: its first argument is a URL.
              'api',
              // Tool bar icons, by name.
              'icon',
              // Event and status names in the editor's own objects.
              'on',
              '#emit',
              '#setStatus',
            ],
          },
          // Element props and route fields that are plumbing, never shown as text. Props that
          // can carry text (aria-label, title, placeholder, alt) stay checked.
          'object-properties': {
            exclude: [
              '[A-Z_-]+',
              'class',
              'id',
              'for',
              'type',
              // Tagged unions' tags.
              'kind',
              'role',
              'href',
              'rel',
              'target',
              'autocomplete',
              'inputmode',
              'method',
              'src',
              'd',
              'viewBox',
              'fill',
              'stroke',
              'screen',
              'scope',
              'mode',
              'dateStyle',
              'timeStyle',
              'content-type',
              // OpenSeadragon's minimap colours.
              'navigator[A-Za-z]+',
              'data-[a-z-]+',
              'aria-(hidden|current|pressed|expanded|controls|describedby|labelledby|live|haspopup|busy)',
            ],
          },
        },
      ],
    },
  },
);
