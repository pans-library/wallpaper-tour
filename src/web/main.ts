import { createI18n } from '../shared/i18n.ts';
import { startApp } from './app.ts';
import { library } from './screens/library.ts';
import { review } from './screens/review.ts';
import { notBuilt } from './screens/not-built.ts';
import { tileJob } from './screens/tile-job.ts';
import { recordShownStrings } from './shown-strings.ts';

const i18n = await createI18n(navigator.language);
recordShownStrings(i18n);
document.documentElement.lang = i18n.language;
const root = document.querySelector<HTMLElement>('#app');

if (root) {
  startApp(root, i18n, {
    library,
    tile: tileJob,
    // OpenSeadragon is most of the bundle; the pages that don't show the image never load it.
    editor: async (ctx) => (await import('./screens/editor.ts')).editor(ctx),
    review,
    export: notBuilt,
  });
}
