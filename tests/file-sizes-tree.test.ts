import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { treeSizes } from "../scripts/file-sizes";

/**
 * The size check's reading of the whole tree, which `pnpm check` runs through
 * real git over the project's own files; the rules it applies to what it reads
 * are in `tests/file-sizes.test.ts`.
 */
describe("the size check's reading of the tree", () => {
  // The bug a merge batch's checks found: its changes together took the
  // project's list of tracked paths past the 1 MiB that execFileSync buffers
  // by default, and reading the tree ended the size check with ENOBUFS.
  it("reads the project's whole tree once its list of tracked paths passes 1 MiB", () => {
    const listed = execFileSync("git", ["ls-files", "-z"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(
      Buffer.byteLength(listed),
      "the tracked paths no longer pass the default buffer",
    ).toBeGreaterThan(1024 * 1024);
    const sizes = treeSizes(process.cwd());
    const waits = "scripts/main-thread-waits.ts";
    expect(sizes[waits]).toBe(readFileSync(waits, "utf8").match(/\n/g)?.length);
    expect(sizes["pnpm-lock.yaml"]).toBeUndefined();
  });
});
