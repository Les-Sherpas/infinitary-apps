import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileDigests } from "./installer-reuse.ts";

export const TAMPERED_COPY = "invalid-signature.zip";

/**
 * The installed check's byte-tampered signed copy, made on the checking Mac
 * from the alphaAfter copy instead of uploaded with the others (INF-5571's
 * plan, part 3). Its source zip must match the digest the build recorded
 * before anything is made from it. One byte added to app.asar breaks the
 * app's seal while the new zip's own digest is honest, so the updater's
 * native signature check, not the transport checksum, must refuse it.
 *
 * It goes into a feed folder of its own, beside links to the signed copies
 * and a digests.json that adds its digest, and the local feed serves that
 * folder. The signed copies' folder stays exactly as built: a build job whose
 * check fails keeps that folder for a reuse, which accepts only the build's
 * exact inventory and digests (scripts/installer-reuse.ts).
 */
export async function makeTamperedCopy(
  fixtures: string,
  version: string,
  work: string,
): Promise<string> {
  const source = `Infinitary-${version}-universal.zip`;
  const digests: Record<string, unknown> = JSON.parse(
    readFileSync(join(fixtures, "digests.json"), "utf8"),
  );
  assert.ok(digests[source], `The fixture digests name no ${source}`);
  assert.equal(digests[TAMPERED_COPY], undefined, "The tampered copy was already made");
  assert.deepEqual(
    await fileDigests(join(fixtures, source)),
    digests[source],
    `The fixture bytes changed: ${source}`,
  );
  const feed = mkdtempSync(join(work, "installer-feed-"));
  for (const name of Object.keys(digests)) symlinkSync(join(fixtures, name), join(feed, name));
  const unpacked = mkdtempSync(join(work, "installer-invalid-signature-"));
  try {
    execFileSync("/usr/bin/ditto", ["-x", "-k", join(fixtures, source), unpacked]);
    appendFileSync(join(unpacked, "Infinitary.app/Contents/Resources/app.asar"), "\n");
    execFileSync("/usr/bin/ditto", [
      "-c",
      "-k",
      "--sequesterRsrc",
      "--keepParent",
      join(unpacked, "Infinitary.app"),
      join(feed, TAMPERED_COPY),
    ]);
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
  }
  digests[TAMPERED_COPY] = await fileDigests(join(feed, TAMPERED_COPY));
  writeFileSync(join(feed, "digests.json"), JSON.stringify(digests, null, 2));
  return feed;
}
