import { describe, expect, it } from 'vitest';
import { isAllowed } from '../../scripts/licenses.ts';
import { repoUrl } from '../../scripts/notices.ts';

describe('license allow-list', () => {
  it('accepts single allowed licenses and rejects others', () => {
    expect(isAllowed('MIT')).toBe(true);
    expect(isAllowed('GPL-3.0-only')).toBe(false);
    expect(isAllowed('AGPL-3.0-or-later')).toBe(false);
    expect(isAllowed('UNKNOWN')).toBe(false);
  });

  it('evaluates OR, AND and parentheses', () => {
    expect(isAllowed('(MIT OR GPL-3.0-only)')).toBe(true);
    expect(isAllowed('(MIT AND CC-BY-3.0)')).toBe(true);
    expect(isAllowed('MIT AND GPL-3.0-only')).toBe(false);
    expect(isAllowed('(GPL-2.0-only OR (MIT AND Apache-2.0))')).toBe(true);
  });
});

describe('notices source links', () => {
  it.each([
    ['formatjs/formatjs', 'https://github.com/formatjs/formatjs'],
    ['github:lukeed/ms', 'https://github.com/lukeed/ms'],
    [
      'git://github.com/juliangruber/balanced-match.git',
      'https://github.com/juliangruber/balanced-match',
    ],
    ['git+https://github.com/fastify/fastify.git', 'https://github.com/fastify/fastify'],
    ['git+ssh://git@github.com/lovell/sharp.git', 'https://github.com/lovell/sharp'],
    ['git@github.com:i18next/i18next.git', 'https://github.com/i18next/i18next'],
  ])('%s -> %s', (raw, want) => {
    expect(repoUrl({ repository: raw })).toBe(want);
    expect(repoUrl({ repository: { url: raw } })).toBe(want);
  });
});
