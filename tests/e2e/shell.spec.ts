/**
 * The app shell at every size in the viewport matrix: each screen's address opens its screen
 * without sideways scrolling, unknown addresses land on the Library, and the back link returns
 * there. The Library and the tile job are pages and may scroll down; the full-window screens
 * (editor, review, export) fit the window.
 */
import { expect, test, type Page } from '@playwright/test';
import { screen as takeScreen } from './fixtures/screen.ts';
import { SHOWN_STRINGS } from '../../src/web/shown-strings.ts';

async function overflow(page: Page) {
  return page.evaluate(() => {
    const el = document.documentElement;
    return { x: el.scrollWidth > el.clientWidth, y: el.scrollHeight > el.clientHeight };
  });
}

const screens = [
  ['#/', 'library'],
  ['#/tile/sources%2Fa.tif', 'tile'],
  ['#/tours/frame-tour', 'editor'],
  ['#/tours/frame-tour/review', 'review'],
  ['#/tours/frame-tour/export', 'export'],
] as const;

/** Screens that are pages and may scroll down. */
const pages = new Set<string>(['library', 'tile']);
/**
 * Screens built so far, tagged by their file in src/web/screens/. The others draw
 * src/web/screens/not-built.ts.
 */
const built = new Map<string, string>([
  ['library', '@library'],
  ['tile', '@tile-job'],
  ['editor', '@editor'],
]);

for (const [hash, screen] of screens) {
  const tag = [built.get(screen) ?? `@${screen}`, ...(built.has(screen) ? [] : ['@not-built'])];
  test(`${screen} screen opens at its address and fits the window`, { tag }, async ({ page }) => {
    await page.goto(`/${hash}`);
    await expect(page.locator('#app')).toHaveAttribute('data-screen', screen);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const { x, y } = await overflow(page);
    expect(x, 'scrolls sideways').toBe(false);
    if (!pages.has(screen)) expect(y, 'scrolls down').toBe(false);
    // Built screens have their own screenshots in their specs, with images in them.
    if (!built.has(screen)) await takeScreen(page, `Shell, ${screen} screen`);
  });
}

test('an unknown address lands on the Library', { tag: '@library' }, async ({ page }) => {
  await page.goto('/#/somewhere/else');
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');
  expect(new URL(page.url()).hash).toBe('#/');
});

test(
  'the back link returns to the Library, and browser Back returns again',
  { tag: ['@library', '@editor'] },
  async ({ page }) => {
    await page.goto('/#/');
    await page.goto('/#/tours/frame-tour');
    await page.getByRole('link', { name: 'Back to Library' }).first().click();
    await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');
    await page.goBack();
    await expect(page.locator('#app')).toHaveAttribute('data-screen', 'editor');
  },
);

test(
  'the tab icon is an SVG, and /favicon.ico answers with it',
  { tag: '@app' },
  async ({ page }) => {
    const missing: string[] = [];
    page.on('response', (res) => {
      if (res.status() === 404) missing.push(res.url());
    });
    await page.goto('/#/');
    await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');

    const href = await page
      .locator('link[rel="icon"]')
      .evaluate((el) => (el as HTMLLinkElement).href);
    for (const url of [href, '/favicon.ico']) {
      const res = await page.request.get(url);
      expect(res.status(), url).toBe(200);
      expect(res.headers()['content-type'], url).toContain('image/svg+xml');
      expect(await res.text(), url).toContain('<svg');
    }
    // The browser can draw it: a malformed SVG still answers 200 but decodes to nothing.
    const drawn = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => {});
      return img.naturalWidth > 0;
    }, href);
    expect(drawn, 'icon decodes').toBe(true);
    expect(missing, 'requests that 404').toEqual([]);

    // For review: the icon at tab and bookmark sizes, on the app's background and on white.
    await page.evaluate((src) => {
      const row = (background: string) => {
        const div = document.createElement('div');
        div.style.cssText = `display:flex;gap:24px;align-items:end;padding:24px;background:${background}`;
        for (const size of [16, 32, 64, 128]) {
          const img = new Image(size, size);
          img.src = src;
          div.append(img);
        }
        return div;
      };
      document.body.replaceChildren(row('var(--bg, #0b0d12)'), row('#ffffff'));
    }, href);
    // The page no longer shows the Library, so its strings shouldn't tie this screenshot to them.
    await page.evaluate((name) => window[name as typeof SHOWN_STRINGS]?.clear(), SHOWN_STRINGS);
    await expect(page.locator('img')).toHaveCount(8);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));
    await takeScreen(page, 'Favicon at 16, 32, 64 and 128 px');
  },
);
