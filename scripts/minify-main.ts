import { type Plugin, transformWithEsbuild } from "vite";

/**
 * Minifies every chunk the main build writes (docs/architecture.md, "Loading
 * the main code"). V8 holds a loaded script's whole source, and the window,
 * the background run and each utility process load these chunks, so their
 * comments, spacing and long local names cost memory in every one of them.
 *
 * Function and class names stay (`keepNames`): logged stack traces, the
 * freeze watchdog's call paths and any code reading a `.name` keep the names
 * the source gave. Code another realm runs is written as string text, which
 * minifying leaves as it was; a function's own source text taken with
 * `toString()` would carry keepNames' `__name` helper call without the helper,
 * so none of the main code does that.
 *
 * It runs once the bundle is complete, the CommonJS shim included, and after
 * Vite's own last renderChunk pass, which would print a minified chunk again
 * in full. Its hook keeps the default order so that
 * `scripts/ascii-source.ts`'s escapes, ordered last, see its output; esbuild
 * writes ASCII only either way.
 * Vite's own `build.minify` is not used: its esbuild options also reach every
 * module's transform, where `keepNames` would add a helper to each module.
 */
export function minifyMainPlugin(): Plugin {
  return {
    name: "minify-main",
    apply: "build",
    enforce: "post",
    async generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const result = await transformWithEsbuild(chunk.code, chunk.fileName, {
          loader: "js",
          format: "esm",
          minify: true,
          keepNames: true,
          charset: "ascii",
          sourcemap: false,
        });
        chunk.code = result.code;
      }
    },
  };
}
