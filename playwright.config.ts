import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { appOrigin } from './e2e/env';

Reflect.set(process.env, 'NODE_ENV', process.env.NODE_ENV ?? 'test');

const playwrightArtifacts = path.join(os.tmpdir(), 'tacet-e2e');

export default defineConfig({
  globalSetup: './e2e/global-setup.ts',
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(playwrightArtifacts, 'report'), open: 'never' }],
  ],
  outputDir: path.join(playwrightArtifacts, 'test-results'),
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    browserName: 'chromium',
    headless: true,
    baseURL: appOrigin,
    actionTimeout: 10_000,
    navigationTimeout: 10_000,
    viewport: { width: 1600, height: 1200 },
    trace: 'retain-on-failure',
  },
});
