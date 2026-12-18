import { defineConfig } from "@playwright/test";

// tests/playwright-transform-cache.test.ts runs this config to see where
// Playwright keeps the JavaScript it compiles from each TypeScript file.
export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: "compiled.pw.ts",
  outputDir: process.env.INFINITARY_FIXTURE_OUTPUT,
  workers: 1,
  retries: 0,
  reporter: "line",
});
