// Egen opsætning til lærerturen med et stort hold, så den ikke kører med de
// almindelige tests (e2e/). Se tools/tur-stort-hold.spec.ts og tools/tur-historik.spec.ts, tools/tur-emner-laas.spec.ts, tools/tur-aftaler.spec.ts, tools/tur-efternoelere.spec.ts, tools/tur-matrix-efternoelere.spec.ts, tools/tur-matrix-stort-hold.spec.ts, tools/tur-efternoeler-historik.spec.ts, tools/tur-eksport-igen.spec.ts, tools/tur-backup-ny-browser.spec.ts, tools/tur-fordel.spec.ts, tools/tur-balancer.spec.ts, tools/tur-ensartede.spec.ts og tools/tur-saml-klyng-laas.spec.ts
// Også tools/tur-opdel-laas.spec.ts, tools/tur-matrix-opdel.spec.ts, tools/tur-oploes-efternoeler.spec.ts, tools/tur-erstat-120.spec.ts, tools/tur-mange-klasser.spec.ts tools/tur-backup-fortsaet.spec.ts tools/tur-tilfaeldig-fortryd.spec.ts, tools/tur-to-faner.spec.ts , tools/tur-udgange.spec.ts tools/tur-ny-laerer.spec.ts tools/tur-vis-historik.spec.ts og tools/tur-nye-makkere.spec.ts (giv filnavnet med for kun at køre den ene).
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /tur-(stort-hold|historik|efternoeler-historik|emner-laas|aftaler|efternoelere|matrix-efternoelere|matrix-stort-hold|eksport-igen|backup-ny-browser|fordel|balancer|ensartede|saml-klyng-laas|opdel-laas|matrix-opdel|oploes-efternoeler|ark-store-grupper|erstat-120|mange-klasser|backup-fortsaet|tilfaeldig-fortryd|to-faner|udgange|ny-laerer|vis-historik|nye-makkere)\.spec\.ts/,
  retries: 0,
  reporter: 'line',
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
