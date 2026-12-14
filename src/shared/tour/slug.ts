/** Tour folder names (slugs). No Node imports: the browser and the server both use it. */

/** Folder names under `tours/`: lowercase letters, digits and `-`. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function isSlug(value: string): boolean {
  return SLUG.test(value);
}

/**
 * How much of a name is read. A slug keeps at most 64 characters, so the rest of a long name
 * can't add to it; cutting the input first keeps the work small whatever is passed in (the
 * schema caps names at 200 characters, but this runs on any string).
 */
const MAX_INPUT = 256;

/**
 * A folder name from a tour name: "Orion Nebula tour" → "orion-nebula-tour".
 *
 * Different names can give the same slug: names that only differ past the 64th character, in
 * accents, case or punctuation. Slugs are made unique where folders are created (`createTour`
 * in store.ts adds `-2`, `-3`… when the folder exists), not here.
 */
export function slugify(name: string): string {
  const slug = name
    .slice(0, MAX_INPUT)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return slug || 'tour';
}
