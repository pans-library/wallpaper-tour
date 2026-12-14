/**
 * A tiny element builder: `h.div({ class: 'row' }, t('library.title'), child)`.
 *
 * The tag is a property name rather than a string argument, so the strings lint rule still
 * checks every text child: only translated text should reach the page. Props whose names are
 * DOM plumbing (class, role, href…) are exempt from that rule in eslint.config.js.
 */

export type Child = Node | string | number | null | undefined | false;

export interface Props {
  class?: string;
  /** Event listeners, keyed by event type. */
  on?: { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
  [attribute: string]: unknown;
}

function build<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  children: Child[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'on') {
      for (const [type, listener] of Object.entries(value as object)) {
        node.addEventListener(type, listener as EventListener);
      }
    } else if (value === true) {
      node.setAttribute(key, '');
    } else if (value !== false && value !== undefined && value !== null) {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

/** Appends children, skipping empty ones; strings and numbers become text nodes. */
export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

type Builders = {
  [K in keyof HTMLElementTagNameMap]: (
    props?: Props,
    ...children: Child[]
  ) => HTMLElementTagNameMap[K];
};

export const h = new Proxy({} as Builders, {
  get:
    (_, tag: string) =>
    (props?: Props, ...children: Child[]) =>
      build(tag as keyof HTMLElementTagNameMap, props, children),
});
