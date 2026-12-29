import { defineConfig, devices } from '@playwright/test';

/** Tests of the built dashboard. They need a report in site/: npm run benchmark && npm run report. */
const PORT = 5191;

export default defineConfig({
  testDir: 'tests/dashboard',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // No retries: a flaky dashboard test should be seen
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: { command: `node src/cli.ts serve --port ${PORT}`, url: `http://localhost:${PORT}` },
});
