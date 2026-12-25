/**
 * Page conditions a test can't reach by clicking: time passing, and the tab being hidden.
 *
 * Time is the page's clock only (`page.clock`, installed before `page.goto`); the server keeps
 * real time, so a job's `startedAt` and time left are still the server's.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { REFRESH_IDLE_MS } from '../../../src/web/screens/library.ts';

/**
 * Moves the page's clock past the Library's next check, so it checks now instead of within a
 * few seconds. Needs `page.clock.install()`.
 */
export async function nextCheck(page: Page): Promise<void> {
  await page.clock.runFor(REFRESH_IDLE_MS);
}

/** Hides or shows the tab, as switching tabs or minimizing the window would. */
export async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Checks `region` credits everything the app is built on, each link opening a new tab. */
export async function expectCredits(region: Locator): Promise<void> {
  for (const [name, host] of [
    ['OpenSeadragon', 'github.com'],
    ['sharp', 'github.com'],
    ['libvips', 'github.com'],
    ['wallpapper', 'github.com'],
    ['Roman first images', 'science.nasa.gov'],
  ]) {
    const link = region.getByRole('link', { name: new RegExp(`^${name}`) });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('href', new RegExp(`^https://${host}/`));
  }
  await expect(region).toContainText('Credit: NASA, STScI, Caltech/IPAC');
  await expect(region).toContainText('AI disclosure: Designed and built with help from Claude');
}

/** The notice every screen shows when the server can't be reached. */
export const disconnected = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Disconnected from the server' });

/** Its short goodbye, once the server answers again. */
export const reconnected = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Reconnected' });
