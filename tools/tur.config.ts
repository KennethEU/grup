// Egen opsætning til lærerturen med et stort hold, så den ikke kører med de
// almindelige tests (e2e/). Se tools/tur-stort-hold.spec.ts.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'tur-stort-hold.spec.ts',
  retries: 0,
  reporter: 'line',
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
