import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { removeOldCompileCache } from "./oldCompileCache";

// The app no longer caches compiled code, and a start removes the folder an
// earlier build left in the data folder (INF-15023's goal).
test("a start removes an earlier build's compile cache and leaves the rest of the data folder", async () => {
  const dataDir = scratchDir("old-compile-cache-");
  // As a cache-writing build left it: compile-cache/<version-size-time>/<Node's version tag>/<entry>.
  const entries = join(
    dataDir,
    "compile-cache",
    "0.8.20-alpha.214-1234-1797545213086",
    "v24.1.0-arm64-5e0c2d4f-501",
  );
  mkdirSync(entries, { recursive: true });
  writeFileSync(join(entries, "a1b2c3d4"), "compiled");
  writeFileSync(join(dataDir, "firstmate.db"), "saved");
  await removeOldCompileCache(dataDir);
  expect(existsSync(join(dataDir, "compile-cache"))).toBe(false);
  expect(existsSync(join(dataDir, "firstmate.db"))).toBe(true);
});
