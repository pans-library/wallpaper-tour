/**
 * What the app is built on, and the AI disclosure. The Library and the tile job screen both
 * show these, from here, so their text and links can't drift apart.
 */
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';

const BUILT_ON = [
  ['openseadragon', 'https://github.com/openseadragon/openseadragon'],
  ['sharp', 'https://github.com/lovell/sharp'],
  ['libvips', 'https://github.com/libvips/libvips'],
  ['wallpapper', 'https://github.com/mczachurski/wallpapper'],
  ['roman', 'https://science.nasa.gov/mission/roman-space-telescope/first-images/'],
] as const;

/** The heading's id, for a landmark to be labelled by. */
export const CREDITS_TITLE_ID = 'credits-title';

/** A heading, the projects and image source with their links, and the disclosure. */
export function credits(i18n: I18n): HTMLElement[] {
  return [
    h.h2({ id: CREDITS_TITLE_ID }, i18n.t('credits.builtOn.title')),
    h.ul(
      { class: 'built-on' },
      ...BUILT_ON.map(([key, href]) =>
        h.li(
          {},
          h.a(
            { href, target: '_blank', rel: 'noopener noreferrer' },
            h.span({ class: 'built-on-name' }, i18n.t(`credits.builtOn.${key}.name`)),
            h.span({ class: 'built-on-desc' }, i18n.t(`credits.builtOn.${key}.description`)),
          ),
        ),
      ),
    ),
    h.p(
      { class: 'disclosure' },
      h.strong({}, i18n.t('credits.aiLabel')),
      ' ',
      i18n.t('credits.aiDisclosure'),
    ),
  ];
}
