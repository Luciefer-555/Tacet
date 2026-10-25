import { defineConfig } from '@playwright/test';

export default defineConfig({
  globalSetup: './e2e/global-setup.ts',
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: 'playwright-report',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    browserName: 'chromium',
    headless: true,
    baseURL: 'http://127.0.0.1:3100',
    actionTimeout: 10_000,
    navigationTimeout: 10_000,
    viewport: { width: 1600, height: 1200 },
    trace: 'retain-on-failure',
  },
});
