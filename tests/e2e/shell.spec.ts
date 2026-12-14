/**
 * The app shell at every size in the viewport matrix: each screen's address opens a page that
 * fits the window, unknown addresses land on the Library, and the back link returns there.
 */
import { expect, test, type Page } from '@playwright/test';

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

for (const [hash, screen] of screens) {
  test(`${screen} screen opens at its address and fits the window`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await expect(page.locator('#app')).toHaveAttribute('data-screen', screen);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await overflow(page)).toEqual({ x: false, y: false });
  });
}

test('an unknown address lands on the Library', async ({ page }) => {
  await page.goto('/#/somewhere/else');
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');
  expect(new URL(page.url()).hash).toBe('#/');
});

test('the back link returns to the Library, and browser Back returns again', async ({ page }) => {
  await page.goto('/#/');
  await page.goto('/#/tours/frame-tour');
  await page.getByRole('link', { name: 'Back to Library' }).first().click();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');
  await page.goBack();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'editor');
});
