// Opsætning til tools/stil-tilstande.spec.ts (beregnet stil før og efter en
// flytning af CSS). Kører ikke med de almindelige tests (e2e/).
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'stil-*.spec.ts',
  workers: 3,
  retries: 0,
  reporter: 'line',
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
