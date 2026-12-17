import { builtinModules } from "node:module";
import { relative, resolve } from "node:path";
import { build, type Rollup } from "vite";
import { expect, test, vi } from "vitest";

/**
 * A window beside a run, or viewing another computer's first mate, loads none
 * of the core's start in its main process: the core's start alone loads it, by
 * dynamic import (src/main/coreCode.ts). This builds the main entry with the
 * app's own bundler and reads which modules the chunks a start loads before
 * any dynamic import hold.
 */

const repo = resolve(__dirname, "..");
// The whole main graph through one Rollup build, with every package outside:
// measured at 12.4 s on the Mac mini, budgeted at five times that, rounded up.
vi.setConfig({ testTimeout: 65_000 });

/**
 * The roots of the code only the core's start runs: its entry, the
 * composition root, the connection that serves devices, the task service and
 * the record. Each pulls in hundreds of modules, so any of them in the
 * window's static chunks means the core's start came back.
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

async function mainChunks(): Promise<Rollup.OutputChunk[]> {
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
  })) as Rollup.RollupOutput;
  return output.output.filter((item): item is Rollup.OutputChunk => item.type === "chunk");
}

/** Every module in the chunks the given chunks load before any dynamic import: themselves and their static imports, all the way down. */
function staticModules(
  chunks: Rollup.OutputChunk[],
  ...entries: Rollup.OutputChunk[]
): Set<string> {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const seen = new Set<string>();
  const modules = new Set<string>();
  const visit = (chunk: Rollup.OutputChunk) => {
    if (seen.has(chunk.fileName)) return;
    seen.add(chunk.fileName);
    for (const id of chunk.moduleIds) modules.add(relative(repo, id));
    for (const name of chunk.imports) {
      const next = byName.get(name);
      if (next) visit(next);
    }
  };
  for (const entry of entries) visit(entry);
  return modules;
}

test("the window's main process loads none of the core's start until the core starts", async () => {
  const chunks = await mainChunks();
  const facade = (path: string) =>
    chunks.find((chunk) => chunk.facadeModuleId === resolve(repo, path));
  // A start evaluates the main entry's static chunks, then src/main/app.ts's.
  const index = facade("src/main/index.ts");
  const app = facade("src/main/app.ts");
  expect(index, "src/main/index.ts is the main entry's chunk").toBeDefined();
  expect(app, "the main entry loads src/main/app.ts as a chunk of its own").toBeDefined();
  if (!index || !app) return;
  const loaded = staticModules(chunks, index, app);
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
