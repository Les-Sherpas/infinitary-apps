import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { expect, test } from "vitest";
import { asciiSourcePlugin } from "../scripts/ascii-source.ts";
import { minifyMainPlugin } from "../scripts/minify-main.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * The main build is minified so each process holds less script source, and
 * keeps what the captain listed with it (INF-14715's plan): function and class
 * names in stack traces, and the Latin-1 rule (docs/architecture.md, "Loading
 * the main code"). Built through Vite with a Node target, as the main build
 * is, since Vite's own last pass prints each chunk again.
 */
test("a minified main chunk keeps its names and stays Latin-1", async () => {
  const dir = scratchDir("minify-main-");
  const entry = join(dir, "entry.ts");
  writeFileSync(
    entry,
    [
      "export const arrow = 'a → b';",
      "export class TaskRecorder { describe(): string { const describedRecorderText = 'Größe'; return describedRecorderText; } }",
      "export function failWithItsName(): never { throw new Error('stopped'); }",
      "",
    ].join("\n"),
  );
  const outDir = join(dir, "out");
  await build({
    configFile: false,
    logLevel: "silent",
    root: dir,
    plugins: [asciiSourcePlugin(), minifyMainPlugin()],
    build: {
      ssr: entry,
      outDir,
      target: "node22",
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: "[name].mjs" } },
    },
  });
  const built = join(outDir, "entry.mjs");
  const text = readFileSync(built, "utf8");
  expect(text).not.toMatch(/[\u0100-\uffff]/);
  expect(text).not.toContain("describedRecorderText");

  const chunk = (await import(pathToFileURL(built).href)) as {
    arrow: string;
    TaskRecorder: new () => { describe(): string };
    failWithItsName: () => never;
  };
  expect(chunk.arrow).toBe("a → b");
  expect(new chunk.TaskRecorder().describe()).toBe("Größe");
  expect(chunk.TaskRecorder.name).toBe("TaskRecorder");
  // Called unbound: V8 would otherwise name the frame after the namespace's
  // property, whatever the function's own name.
  const fail = chunk.failWithItsName;
  let stack = "";
  try {
    fail();
  } catch (error) {
    stack = (error as Error).stack ?? "";
  }
  expect(stack).toMatch(/at failWithItsName \(/);
});
