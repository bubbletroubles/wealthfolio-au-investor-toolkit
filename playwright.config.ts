import { defineConfig, devices } from '@playwright/test';

// The packaged add-on in a real browser: `pnpm build`, then `pnpm test:browser`.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: !!process.env.CI,
  timeout: 20_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'vite build -c e2e/vite.config.ts && vite preview -c e2e/vite.config.ts',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
});
