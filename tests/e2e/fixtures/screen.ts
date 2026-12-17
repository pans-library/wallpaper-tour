/**
 * Screenshots for pull request review, taken by the e2e tests at the moment a test has just
 * checked what the screen shows.
 *
 * They only run with `SCREENS=1` and only in the window sizes a PR's screenshot table has, so a
 * plain `npm run e2e` takes none. Each one is a test attachment: the Playwright report shows it,
 * and tests/e2e/screens-reporter.ts collects them for the gallery that CI uploads.
 */
import { test, type Page } from '@playwright/test';
import { SCREEN_SIZES } from '../../../scripts/screens.ts';
import { SHOWN_STRINGS } from '../../../src/web/shown-strings.ts';

// The window sizes shown in a PR live with the script that builds the gallery, which needs
// nothing but Node.
export { SCREEN_SIZES };

/**
 * Attachment names: `screen › <title>` and `flow › <title> › <step caption>`, and next to each
 * image `strings › <title>`, the message keys the page had drawn (JSON).
 */
export const SCREEN_PREFIX = 'screen › ';
export const FLOW_PREFIX = 'flow › ';
export const STRINGS_PREFIX = 'strings › ';
export const SEPARATOR = ' › ';

function sizeOf(viewport: { width: number; height: number } | null | undefined) {
  return viewport ? `${viewport.width}x${viewport.height}` : '';
}

function enabled(): boolean {
  if (!process.env.SCREENS) return false;
  // One browser's screenshots are enough for review; the others' would only double the table.
  const { browserName, defaultBrowserType } = test.info().project.use;
  if ((browserName ?? defaultBrowserType) !== 'chromium') return false;
  const size = sizeOf(test.info().project.use.viewport);
  return (SCREEN_SIZES as readonly string[]).includes(size);
}

function checkTitle(text: string) {
  if (!text.trim() || text.includes(SEPARATOR.trim()) || /[\r\n]/.test(text)) {
    throw new Error(`Screenshot titles are one line without "›": ${JSON.stringify(text)}`);
  }
}

async function capture(page: Page, name: string, title: string) {
  const body = await page.screenshot({ animations: 'disabled', caret: 'hide' });
  await test.info().attach(name, { body, contentType: 'image/png' });
  // Which strings this screenshot shows, so a PR that edits one can highlight it.
  const keys = await page.evaluate(
    (name) => [...(window[name as typeof SHOWN_STRINGS] ?? [])],
    SHOWN_STRINGS,
  );
  await test.info().attach(`${STRINGS_PREFIX}${title}`, {
    body: JSON.stringify(keys),
    contentType: 'application/json',
  });
}

/** A still of the page, titled as its row in the PR's screenshot table. */
export async function screen(page: Page, title: string): Promise<void> {
  checkTitle(title);
  if (enabled()) await capture(page, `${SCREEN_PREFIX}${title}`, title);
}

/**
 * Steps of one workflow, shown as an animation (and the stills under it). Call `step` at each
 * state the test has checked, in order.
 */
export function screenFlow(page: Page, title: string) {
  checkTitle(title);
  return {
    async step(caption: string): Promise<void> {
      checkTitle(caption);
      if (enabled()) await capture(page, `${FLOW_PREFIX}${title}${SEPARATOR}${caption}`, title);
    },
  };
}
