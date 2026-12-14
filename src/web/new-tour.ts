/**
 * Starting a tour on a source: created at once, named after the source, at the default output
 * size, then opened in the editor. The Library's "New tour" and a finished tile job both use it.
 * See docs/design.md, "Web app".
 */
import { sourceTitle } from '../shared/source-name.ts';
import { DEFAULT_OUTPUT } from '../shared/tour/presets.ts';
import { createTour, type LibrarySource } from './api.ts';
import type { ScreenContext } from './app.ts';

export async function startTour(
  { i18n, signal, go }: ScreenContext,
  source: LibrarySource,
  { replace = false } = {},
): Promise<void> {
  if (!source.width || !source.height) throw new Error(i18n.t('library.unreadable'));
  const created = await createTour(
    {
      schemaVersion: 1,
      name: i18n.t('library.newTourName', { source: sourceTitle(source.path) }),
      source: {
        path: source.path,
        width: source.width,
        height: source.height,
        fileSize: source.fileSize,
      },
      output: { ...DEFAULT_OUTPUT },
      mode: 'time',
      frames: [],
    },
    signal,
  );
  go({ screen: 'editor', slug: created.slug }, { replace });
}
