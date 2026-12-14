import { describe, expect, it } from 'vitest';
import { parseHash, toHash, type Route } from '../../src/web/routes.ts';

describe('routes', () => {
  const routes: Route[] = [
    { screen: 'library' },
    { screen: 'tile', source: 'sources/orion-nebula/Full-Res-For-Print.tif' },
    { screen: 'tile', source: 'sources/with space/ü #1.png' },
    { screen: 'editor', slug: 'orion-nebula-tour' },
    { screen: 'review', slug: 'orion-nebula-tour' },
    { screen: 'export', slug: 'tour-2' },
  ];

  it('reads back every hash it writes', () => {
    for (const route of routes) expect(parseHash(toHash(route))).toEqual(route);
  });

  it('keeps a source path in one hash segment', () => {
    expect(toHash(routes[1]!)).toBe('#/tile/sources%2Forion-nebula%2FFull-Res-For-Print.tif');
  });

  it('sends anything unknown to the Library', () => {
    for (const hash of [
      '',
      '#',
      '#/',
      '#/nowhere',
      '#/tours',
      '#/tours/Not_A_Slug',
      '#/tours/ok/unknown',
      '#/tours/ok/review/extra',
      '#/tile',
      '#/tile/%E0%A4%A',
    ]) {
      expect(parseHash(hash), hash).toEqual({ screen: 'library' });
    }
  });
});
