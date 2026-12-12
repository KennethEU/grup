// Egen opsætning til målingen af udskriften med lange grupper, så den ikke
// kører med de almindelige tests (e2e/). Se tools/udskrift-lange-grupper.spec.ts.
// Kun Chromium: page.pdf() findes kun dér.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'udskrift-lange-grupper.spec.ts',
  retries: 0,
  reporter: 'line',
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
