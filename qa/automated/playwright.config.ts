import { defineConfig, devices } from '@playwright/test';

// Needs the "titan" academy running (pnpm tenant up titan). Tests the production build. If something already answers on :8081,
// that is tested instead: stop it first when you want the build.
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results',
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8081',
    trace: 'retain-on-failure',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    ...(process.env.QA_CHANNEL && { channel: process.env.QA_CHANNEL }),
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], ...(process.env.QA_CHANNEL && { channel: process.env.QA_CHANNEL }) } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: 'pnpm --filter @tams/mobile export:web && node serve.mjs',
    url: 'http://localhost:8081',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
