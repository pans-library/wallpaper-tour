/**
 * Makes the page's requests to the app fail, so a test can reach the error screens and retry
 * buttons that a healthy server never shows.
 *
 * Built on `page.route`: only requests whose method and path match are touched, and only
 * `times` of them (all of them if `times` is left out); the rest go to the server as usual.
 */
import type { Page, Route } from '@playwright/test';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type Failure =
  /** Answer with this status and a JSON body, without asking the server. */
  | { status: number; body?: unknown }
  /** Answer with this status and a body that isn't JSON, as a proxy's error page would. */
  | { status: number; text: string }
  /** Drop the request, as a network error or a stopped server would. */
  | { abort: true }
  /** Hold the request until `release()`, then send it to the server. */
  | { hold: true };

export interface FailedRequests {
  /** How many matching requests have been caught so far. */
  hits(): number;
  /** Sends held requests on to the server and stops catching new ones. */
  release(): Promise<void>;
}

/**
 * Catches requests to `path` (a pathname like `/api/jobs`, or a pattern for one) made with
 * `method`, and fails them as `how` says.
 */
export async function failRequest(
  page: Page,
  method: Method,
  path: string | RegExp,
  how: Failure,
  { times = Number.POSITIVE_INFINITY }: { times?: number } = {},
): Promise<FailedRequests> {
  let hits = 0;
  let released = false;
  const held: Route[] = [];
  const matches = (url: URL) =>
    typeof path === 'string' ? url.pathname === path : path.test(url.pathname);

  await page.route(matches, async (route) => {
    if (released || route.request().method() !== method || hits >= times) {
      return route.fallback();
    }
    hits++;
    if ('hold' in how) {
      held.push(route);
    } else if ('abort' in how) {
      await route.abort('connectionrefused');
    } else if ('text' in how) {
      await route.fulfill({ status: how.status, contentType: 'text/html', body: how.text });
    } else {
      await route.fulfill({
        status: how.status,
        contentType: 'application/json',
        body: JSON.stringify(how.body ?? { error: 'test-failure' }),
      });
    }
  });

  return {
    hits: () => hits,
    async release() {
      released = true;
      await Promise.all(held.splice(0).map((route) => route.continue()));
    },
  };
}
