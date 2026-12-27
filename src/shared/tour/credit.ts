/** A tour's image credit and the page its image comes from, both optional in tour.json. */
import type { Tour } from './types.ts';

/** `tour` with this credit and link; an empty one is left out. */
export function withCredit(tour: Tour, credit: string, url: string): Tour {
  const source = { ...tour.source };
  delete source.credit;
  delete source.url;
  if (credit) source.credit = credit;
  if (url) source.url = url;
  return { ...tour, source };
}

/**
 * A web address as tour.json takes it, or null if `text` isn't one. Browsers accept characters
 * that the schema's `uri` format doesn't, such as `|` or a second `#`; those are escaped, so an
 * address copied from a browser is never refused when the tour is saved.
 */
export function webAddress(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const escape = (part: string) =>
    part
      .replace(/%(?![0-9a-f]{2})/gi, '%25')
      .replace(/[^\w\-.~:/?@!$&'()*+,;=%]/g, (c) => encodeURIComponent(c));
  const hash = url.hash && `#${escape(url.hash.slice(1))}`;
  return url.origin + escape(url.pathname + url.search) + hash;
}
