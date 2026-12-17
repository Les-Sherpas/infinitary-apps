import { defineConfig } from "@playwright/test";

/**
 * The page a shared card's link opens, in the three browser engines at a phone's and a desktop's width
 * (docs/card-links.md, "Testing the page"). One worker: the containment tests read one collector.
 */
const engines = ["chromium", "firefox", "webkit"] as const;
const widths = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
] as const;

export default defineConfig({
  testDir: "tests/share-page",
  testMatch: /\.spec\.ts$/,
  globalSetup: "./tests/share-page/setup.ts",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "out/share-page-report" }]]
    : [["list"]],
  outputDir: "out/share-page-results",
  use: { trace: "retain-on-failure" },
  projects: engines.flatMap((engine) =>
    widths.map((width) => ({
      name: `${engine}-${width.name}`,
      use: { browserName: engine, viewport: width.viewport },
    })),
  ),
});
