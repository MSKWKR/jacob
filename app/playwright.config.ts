import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'
import { FAKE_JEV_PORT, TIME_ZONE } from './e2e/env'

export default defineConfig({
  testDir: './e2e',
  // Not the whole of test-results/, which also holds the build being served.
  outputDir: 'test-results/artifacts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    timezoneId: TIME_ZONE,
    trace: 'retain-on-failure',
  },
  // The real API server is started per test and serves the app (see e2e/fixtures.ts). This one holds no state.
  webServer: [
    {
      command: `uv run --frozen uvicorn tests.fake_jev:app --host 127.0.0.1 --port ${FAKE_JEV_PORT}`,
      cwd: fileURLToPath(new URL('../server', import.meta.url)),
      url: `http://127.0.0.1:${FAKE_JEV_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
