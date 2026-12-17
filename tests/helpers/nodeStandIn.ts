import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { shellWord } from "../../src/core/devices/shellWord";

/**
 * Writes `source`, a Node program, as an executable stand-in at `path`.
 *
 * The kernel ends a #! line's program at its first space, and Node may be kept
 * under a folder whose name holds one, such as Application Support, so a
 * `#!${process.execPath}` line fails with "bad interpreter" there. `path` is a
 * /bin/sh launcher that starts this Node by its quoted path instead.
 *
 * The program sits in a `.node` folder beside `path` under the same name, so a
 * stand-in installed under several names still reads its name from
 * `process.argv[1]`, and Node still detects whether it is CommonJS or an ES module.
 */
export function writeNodeStandIn(path: string, source: string): void {
  const program = join(dirname(path), ".node", basename(path));
  mkdirSync(dirname(program), { recursive: true });
  writeFileSync(program, source);
  writeFileSync(
    path,
    `#!/bin/sh\nexec ${shellWord(process.execPath)} ${shellWord(program)} "$@"\n`,
  );
  chmodSync(path, 0o755);
}
