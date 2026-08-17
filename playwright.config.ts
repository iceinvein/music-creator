import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const dataDirectory = join(
  tmpdir(),
  `music-creator-e2e-${process.pid}-${Date.now()}`,
);
process.env.MUSIC_CREATOR_E2E_DATA_DIR = dataDirectory;

export default defineConfig({
  testDir: "./apps/web/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: "line",
  outputDir: "./test-results",
  globalTeardown: "./apps/web/e2e/global-teardown.ts",
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "bun run --cwd apps/server dev:e2e",
      url: "http://127.0.0.1:3001/api/health",
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        MUSIC_CREATOR_ENGINE: "fake",
        MUSIC_CREATOR_DATA_DIR: dataDirectory,
        MUSIC_CREATOR_E2E_CONTROLS: "1",
      },
    },
    {
      command: "bun run --cwd apps/web dev",
      url: "http://127.0.0.1:5173",
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile-webkit",
      use: {
        ...devices["iPhone 13"],
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: "reduced-motion-chromium",
      testMatch: ["**/accessibility.spec.ts", "**/responsive.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      },
    },
  ],
});
