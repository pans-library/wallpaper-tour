import { expect, test } from '@playwright/test';

test('app shell loads with no horizontal overflow', { tag: '@app' }, async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('banner')).toContainText('Wallpaper Tour');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
