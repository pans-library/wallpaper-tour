import { defineConfig, devices } from '@playwright/test';

// Viewport matrix from docs/design.md, "Testing".
const viewports = [
  [1024, 640],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
] as const;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [
    ...(process.env.CI
      ? ([['github'], ['html', { open: 'never' }]] as const)
      : ([['list']] as const)),
    // Screenshots for PR review (tests/e2e/fixtures/screen.ts); npm run screens, or CI on PRs.
    ...(process.env.SCREENS ? ([['./tests/e2e/screens-reporter.ts']] as const) : []),
  ],
  use: { baseURL: 'http://127.0.0.1:4317' },
  projects: [
    ...viewports.map(([width, height]) => ({
      name: `chromium-${width}x${height}`,
      // The tile and server specs run once in their own projects below. Named one by one, so
      // a new spec that merely starts with "tile-" (like the tile job screen's) still runs here.
      testIgnore: /tile-(render|rebuild|perf)\.spec|request-guard\.spec/,
      use: { ...devices['Desktop Chrome'], viewport: { width, height } },
      // CI draws in software, so a window past 1440 × 900 has far more pixels and tiles to draw
      // per step while other tests run. Long editor tests there can pass 30 s with nothing wrong.
      ...(width * height > 1440 * 900 ? { timeout: 60_000 } : {}),
    })),
    // The other engines the app supports, once each at the mocks' laptop size: the five sizes
    // above already cover layout, so these check that behaviour matches in Firefox and Safari.
    {
      name: 'firefox-1280x800',
      testIgnore: /tile-(render|rebuild|perf)\.spec|request-guard\.spec/,
      use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'webkit-1280x800',
      testIgnore: /tile-(render|rebuild|perf)\.spec|request-guard\.spec/,
      use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
      // Safari's preset draws at 2×, like a Retina Mac: as many device pixels as the largest
      // windows above, so it gets their time too.
      timeout: 60_000,
    },
    // Tile caches in OpenSeadragon: once, at the mocks' laptop size (fewer tiles per screen
    // than a big window, so it stays quick on every PR).
    {
      name: 'tiles',
      testMatch: /tile-render/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // The server as a real browser meets it: the request guard against other sites, and a tile
    // cache rebuilt under an open viewer. Each test starts its own app; one size is enough.
    {
      name: 'server-in-browser',
      testMatch: /request-guard|tile-rebuild/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        // A DNS-rebinding attack without DNS: this hostname resolves to loopback in the browser.
        launchOptions: { args: ['--host-resolver-rules=MAP rebind.test 127.0.0.1'] },
      },
    },
    // Timed comparison of tile settings: minutes on CI, so only with TILE_PERF=1
    // (npm run e2e:tile-perf, .github/workflows/tile-perf.yml).
    ...(process.env.TILE_PERF
      ? [
          {
            name: 'tile-perf',
            testMatch: /tile-perf/,
            fullyParallel: false,
            use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'npm run build && npm start',
    url: 'http://127.0.0.1:4317/api/health',
    // Whatever port the checkout's config.json sets, the tests look here.
    env: { PORT: '4317' },
    reuseExistingServer: !process.env.CI,
  },
});
