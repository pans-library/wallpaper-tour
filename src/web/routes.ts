/**
 * The app's screens and their addresses. Routing uses the URL hash (`#/tours/orion`), so the
 * server only ever serves index.html and every screen survives a reload.
 *
 * Pure functions, no DOM: the unit tests import this file.
 */
import { isSlug } from '../shared/tour/slug.ts';

export type ScreenName = 'library' | 'tile' | 'editor' | 'review' | 'export';

export type Route =
  | { screen: 'library' }
  /** Screen 3: the tile job for a source, by its path in the workspace (`sources/…`). */
  | { screen: 'tile'; source: string }
  | { screen: 'editor'; slug: string }
  | { screen: 'review'; slug: string }
  /** Screen 6 is a dialog over review, so it has its own address but draws review behind it. */
  | { screen: 'export'; slug: string };

/** Reads a route from a location hash. Anything unknown is the Library. */
export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '');
  const parts = path.split('/').filter(Boolean);
  const [first, second, third, ...rest] = parts;
  if (parts.length === 0) return { screen: 'library' };
  if (first === 'tile' && second && parts.length === 2) {
    const source = safeDecode(second);
    if (source) return { screen: 'tile', source };
  }
  if (first === 'tours' && second && isSlug(second) && rest.length === 0) {
    if (third === undefined) return { screen: 'editor', slug: second };
    if (third === 'review') return { screen: 'review', slug: second };
    if (third === 'export') return { screen: 'export', slug: second };
  }
  return { screen: 'library' };
}

/** The hash for a route; `parseHash(toHash(r))` gives `r` back. */
export function toHash(route: Route): string {
  switch (route.screen) {
    case 'library':
      return '#/';
    case 'tile':
      return `#/tile/${encodeURIComponent(route.source)}`;
    case 'editor':
      return `#/tours/${route.slug}`;
    case 'review':
      return `#/tours/${route.slug}/review`;
    case 'export':
      return `#/tours/${route.slug}/export`;
  }
}

function safeDecode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}
