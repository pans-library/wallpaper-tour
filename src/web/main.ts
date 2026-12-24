import { createI18n } from '../shared/i18n.ts';
import { startApp } from './app.ts';
import { connectionNotice } from './components/connection-notice.ts';
import { connection } from './connection.ts';
import { library } from './screens/library.ts';
import { tileJob } from './screens/tile-job.ts';
import { recordShownStrings } from './shown-strings.ts';

const i18n = await createI18n(navigator.language);
recordShownStrings(i18n);
document.documentElement.lang = i18n.language;
const root = document.querySelector<HTMLElement>('#app');

if (root) {
  connectionNotice(i18n, connection);
  connection.start();
  startApp(root, i18n, {
    library,
    tile: tileJob,
    // OpenSeadragon is most of the bundle; the pages that don't show the image never load it.
    editor: async (ctx) => (await import('./screens/editor.ts')).editor(ctx),
    // Review and export share the thumbnails and the tour checks with the editor: loaded with
    // them, the Library and tile pages stay small.
    review: async (ctx) => (await import('./screens/review.ts')).review(ctx),
    export: async (ctx) => (await import('./screens/export.ts')).exportScreen(ctx),
  });
}
