import {defineConfig, devices} from '@playwright/test';

/**
 * The web UI's tests in a browser (e2e/), each against a gateway of its own,
 * with the packages as built.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  reporter: 'list',
  timeout: 30_000,
  use: {trace: 'retain-on-failure'},
  projects: [{name: 'chromium', use: devices['Desktop Chrome']}],
});
