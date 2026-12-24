import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'
import { APP_ORIGIN, FAKE_JEV_PORT, TIME_ZONE } from './e2e/env'

// Its own build directory: the E2E build's looser CSP must never end up in dist/.
const outDir = 'test-results/dist'
const { hostname, port } = new URL(APP_ORIGIN)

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
    baseURL: APP_ORIGIN,
    locale: 'en-US',
    timezoneId: TIME_ZONE,
    trace: 'retain-on-failure',
  },
  // The real API server is started per test (see e2e/fixtures.ts). These two hold no state.
  webServer: [
    {
      command:
        `npm run build -- --outDir ${outDir} && ` +
        `npm run preview -- --outDir ${outDir} --host ${hostname} --port ${port} --strictPort`,
      url: APP_ORIGIN,
      env: { E2E: '1', BASE_PATH: '/' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `uv run --frozen uvicorn tests.fake_jev:app --host 127.0.0.1 --port ${FAKE_JEV_PORT}`,
      cwd: fileURLToPath(new URL('../server', import.meta.url)),
      url: `http://127.0.0.1:${FAKE_JEV_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
