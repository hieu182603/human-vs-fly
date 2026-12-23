import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  ...(process.env['HVF_E2E_OUTPUT'] ? { outputDir: process.env['HVF_E2E_OUTPUT'] } : {}),
  timeout: 60_000,
  // Headless Chromium draws WebGL on the CPU and uses every core, so parallel tests starve each other.
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    launchOptions: {
      ...(process.env['HVF_CHROMIUM_PATH']
        ? { executablePath: process.env['HVF_CHROMIUM_PATH'] }
        : {}),
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 960, height: 540 } },
    },
  ],
  webServer: {
    command: 'pnpm preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
  },
});
