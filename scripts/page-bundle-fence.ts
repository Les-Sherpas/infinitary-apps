import { relative } from "node:path";
import { normalizePath, type Plugin } from "vite";

/**
 * Refuses a build whose bundle holds a fenced module, naming the imports
 * that brought it in. The window's page keeps the message contract out
 * (`src/shared/ipc.ts` and its channel files): only the preload checks
 * answers and pushes against it, and a second copy in the page holds the
 * page's memory at rest for nothing. A type-only import is erased before
 * the bundle is built, so it passes.
 *
 * `fenced` holds absolute files, or folders ending in `/` that fence every
 * file under them. Vite names modules with forward slashes on every
 * system, so both sides are compared that way.
 */
export function pageBundleFencePlugin(root: string, fenced: readonly string[]): Plugin {
  const paths = fenced.map((path) => {
    const normal = normalizePath(path);
    return path.endsWith("/") && !normal.endsWith("/") ? `${normal}/` : normal;
  });
  const isFenced = (id: string) =>
    paths.some((path) => (path.endsWith("/") ? id.startsWith(path) : id === path));
  return {
    name: "page-bundle-fence",
    apply: "build",
    buildEnd(error) {
      if (error) return;
      const show = (id: string) => relative(root, id);
      for (const id of this.getModuleIds()) {
        if (!isFenced(id)) continue;
        const chain = [id];
        const seen = new Set(chain);
        for (let at = this.getModuleInfo(id); at; ) {
          const next = [...at.importers, ...at.dynamicImporters].find((one) => !seen.has(one));
          if (!next) break;
          chain.unshift(next);
          seen.add(next);
          at = this.getModuleInfo(next);
        }
        this.error(
          `${show(id)} is kept out of this bundle; it came in through ${chain.map(show).join(" -> ")}. Import its constants from a small shared file, or import only its types.`,
        );
      }
    },
  };
}
