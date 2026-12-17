import { join } from "node:path";

/**
 * Infinitary's own command folders - `axi-bin`, the task commands and their
 * launcher, and `load-bin`, the load line's programs - in an installed app or
 * a checkout. A protected run may never name a file inside one
 * (docs/secrets.md, "The crew's pre-check"): those commands reach their task
 * only from its own shell.
 */
export function appCommandFolders(app: {
  packaged: boolean;
  appDir: string;
  resourcesDir: string;
}): string[] {
  return app.packaged
    ? [join(app.resourcesDir, "axi-bin"), join(app.resourcesDir, "load-bin")]
    : [join(app.appDir, "resources", "axi-bin"), join(app.appDir, "vendor", "load-bin")];
}
