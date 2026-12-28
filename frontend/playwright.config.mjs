import { defineConfig } from "@playwright/test";

const port = process.env.BULKMAILER_TEST_PORT || "32180";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: ".test-work/playwright-results",
  workers: 1,
  retries: 0,
  globalSetup: "./tests/fixtures/browser-server.cjs",
  globalTimeout: 300000,
  use: { baseURL, browserName: "chromium", reducedMotion: "reduce" },
});
