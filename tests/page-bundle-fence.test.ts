import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { expect, test } from "vitest";
import { pageBundleFencePlugin } from "../scripts/page-bundle-fence.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * The window's page keeps the message contract out of its bundle, and its
 * build fails if the page imports the contract again (the approved memory
 * plan's page-contract part). Each fixture is a page in the shape of the
 * app's: an entry, a shared helper and a contract with its channel files.
 */

function page(files: Record<string, string>): string {
  const dir = realpathSync(scratchDir("page-fence-"));
  const all: Record<string, string> = {
    "shared/ipc.ts": [
      'import { cardChannels } from "./channels/cards";',
      "export const PROTOCOL_VERSION = '16.0.0';",
      "export const invokeContract = { ...cardChannels };",
      "export type InvokeChannel = keyof typeof invokeContract;",
      "",
    ].join("\n"),
    "shared/channels/cards.ts":
      "export const cardChannels = { 'inf:cards:list': { reach: 'views' } };\n",
    "shared/protocolVersion.ts": "export const VIEW_FLOOR = 15;\n",
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

function buildPage(dir: string) {
  return build({
    configFile: false,
    logLevel: "silent",
    root: dir,
    plugins: [
      pageBundleFencePlugin(dir, [join(dir, "shared/ipc.ts"), `${join(dir, "shared/channels")}/`]),
    ],
    build: {
      outDir: join(dir, "out"),
      write: false,
      minify: false,
      rollupOptions: { input: join(dir, "main.ts") },
    },
  });
}

test("a page that imports the contract fails to build, naming the imports that brought it in", async () => {
  const dir = page({
    "main.ts": 'import { placeOf } from "./shared/place";\nconsole.log(placeOf("theme"));\n',
    "shared/place.ts": [
      'import { invokeContract } from "./ipc";',
      "export const placeOf = (name: string) => name in invokeContract;",
      "",
    ].join("\n"),
  });
  await expect(buildPage(dir)).rejects.toThrow(
    "shared/ipc.ts is kept out of this bundle; it came in through main.ts -> shared/place.ts -> shared/ipc.ts.",
  );
});

test("a page that imports the contract later, on demand, fails to build too", async () => {
  const dir = page({
    "main.ts":
      'void import("./shared/ipc").then(({ invokeContract }) => console.log(invokeContract));\n',
  });
  await expect(buildPage(dir)).rejects.toThrow(
    "kept out of this bundle; it came in through main.ts",
  );
});

test("a page that reads the contract's types and its version file alone builds", async () => {
  const dir = page({
    "main.ts": [
      'import type { InvokeChannel } from "./shared/ipc";',
      'import { VIEW_FLOOR } from "./shared/protocolVersion";',
      "const channel: InvokeChannel = 'inf:cards:list';",
      "console.log(channel, VIEW_FLOOR);",
      "",
    ].join("\n"),
  });
  await expect(buildPage(dir)).resolves.toBeDefined();
});
