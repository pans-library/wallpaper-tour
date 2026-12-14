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
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://127.0.0.1:4317' },
  projects: [
    ...viewports.map(([width, height]) => ({
      name: `chromium-${width}x${height}`,
      testIgnore: /tile-perf/,
      use: { ...devices['Desktop Chrome'], viewport: { width, height } },
    })),
    // Measures tile loading; once, at one size, so its timings aren't split across workers.
    {
      name: 'tile-perf',
      testMatch: /tile-perf/,
      fullyParallel: false,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } },
    },
  ],
  webServer: {
    command: 'npm run build && npm start',
    url: 'http://127.0.0.1:4317/api/health',
    reuseExistingServer: !process.env.CI,
  },
});
