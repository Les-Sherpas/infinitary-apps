import { builtinModules } from "node:module";
import { relative, resolve } from "node:path";
import type { OutputChunk, RollupOutput } from "rollup";
import { build } from "vite";
import { expect, test, vi } from "vitest";

/**
 * A window beside a run, or viewing another computer's first mate, loads no
 * core code in its main process (INF-14715's plan, part window-no-core: the
 * window main process evaluated the whole core and never ran it, about 187 MB
 * of its 216 MB at rest). The core start alone loads that code, by dynamic
 * import (src/main/coreCode.ts). This builds the main entry with the app's
 * own bundler and reads which modules the chunks a start loads before any
 * dynamic import hold.
 */

const repo = resolve(__dirname, "..");
// The whole main graph through one Rollup build, with every package outside:
// measured at 12.4 s on the Mac mini, budgeted at five times that.
vi.setConfig({ testTimeout: 62_000 });

/**
 * The roots of the code only the core's start runs: its entry, the
 * composition root, the connection that serves devices, the task service and
 * the record. Each pulls in hundreds of modules, so any of them in the
 * window's static chunks means the core's code came back.
 */
const CORE_ROOTS = [
  "src/core/index.ts",
  "src/core/services.ts",
  "src/main/homeConnection.ts",
  "src/core/connection/connection.ts",
  "src/core/tasks/taskService.ts",
  "src/core/storage/db.ts",
];

const builtins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);

async function mainChunks(): Promise<OutputChunk[]> {
  const output = (await build({
    configFile: false,
    logLevel: "silent",
    root: repo,
    resolve: {
      alias: {
        "@core": resolve(repo, "src/core"),
        "@shared": resolve(repo, "src/shared"),
      },
    },
    define: {
      __FM_CONTRACT_REVISIONS__: "[]",
      __INF_CONTRACT_CHANGES__: "[]",
    },
    build: {
      write: false,
      minify: false,
      ssr: true,
      rollupOptions: {
        input: {
          index: resolve(repo, "src/main/index.ts"),
          app: resolve(repo, "src/main/app.ts"),
        },
        // Packages stay outside, as the app's own are: only the app's modules are read.
        external: (id) =>
          builtins.has(id) ||
          id === "electron" ||
          id.startsWith("virtual:") ||
          (/^[@\w]/.test(id) && !/^@(core|shared)\//.test(id)),
        output: { format: "es" },
      },
    },
  })) as RollupOutput;
  return output.output.filter((item): item is OutputChunk => item.type === "chunk");
}

/** Every module in the chunks a chunk loads before any dynamic import: itself and its static imports, all the way down. */
function staticModules(chunks: OutputChunk[], entry: OutputChunk): Set<string> {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const seen = new Set<string>();
  const modules = new Set<string>();
  const visit = (chunk: OutputChunk) => {
    if (seen.has(chunk.fileName)) return;
    seen.add(chunk.fileName);
    for (const id of chunk.moduleIds) modules.add(relative(repo, id));
    for (const name of chunk.imports) {
      const next = byName.get(name);
      if (next) visit(next);
    }
  };
  visit(entry);
  return modules;
}

test("the window's main process loads none of the core's code until the core starts", async () => {
  const chunks = await mainChunks();
  const app = chunks.find((chunk) => chunk.facadeModuleId === resolve(repo, "src/main/app.ts"));
  expect(app, "the main entry loads src/main/app.ts as a chunk of its own").toBeDefined();
  if (!app) return;
  const loaded = staticModules(chunks, app);
  expect(loaded.has("src/main/shell.ts")).toBe(true);
  expect(CORE_ROOTS.filter((root) => loaded.has(root))).toEqual([]);

  // The core's start still reaches them, through the chunk it loads by dynamic import.
  // A module of re-exports alone is no chunk's facade: its chunk is the one holding it.
  const core = chunks.find((chunk) =>
    chunk.moduleIds.includes(resolve(repo, "src/main/coreCode.ts")),
  );
  expect(core, "src/main/coreCode.ts is a chunk loaded by dynamic import").toBeDefined();
  if (!core) return;
  expect(app.dynamicImports).toContain(core.fileName);
  const started = staticModules(chunks, core);
  expect(CORE_ROOTS.filter((root) => !started.has(root))).toEqual([]);
});
