import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
const [, , entry, outfile] = process.argv;
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");
const root = resolve(".");
await build({
  entryPoints: [entry], bundle: true, platform: "node", format: "esm", target: "node22", outfile, logLevel: "error",
  alias: { electron: join(dirname(resolve(entry)), "electron-shim.mjs"), "@labroot": root, "@core": join(root, "src/core"), "@shared": join(root, "src/shared") },
  nodePaths: [resolve("node_modules")],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
