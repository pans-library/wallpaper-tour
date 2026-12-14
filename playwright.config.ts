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
  projects: viewports.map(([width, height]) => ({
    name: `chromium-${width}x${height}`,
    use: { ...devices['Desktop Chrome'], viewport: { width, height } },
  })),
  webServer: {
    command: 'npm run build && npm start',
    url: 'http://127.0.0.1:4317/api/health',
    reuseExistingServer: !process.env.CI,
  },
});
