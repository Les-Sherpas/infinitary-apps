import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fixtureNames, verifyFixtureFiles } from "../scripts/installer-reuse";
import { makeTamperedCopy, TAMPERED_COPY } from "../scripts/installer-tampered-copy";
import { scratchDir } from "./helpers/scratchDirs";

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const versions = JSON.parse(
  readFileSync("tests/fixtures/installed-updates/versions.json", "utf8"),
) as Parameters<typeof fixtureNames>[0];

// The signed copies' folder as scripts/build-installer-fixtures.sh leaves it:
// each version's app zipped with ditto, the two disk images, versions.json and
// the digests its closing step records for every zip and disk image.
function builtFixtures(root: string) {
  const fixtures = join(root, "installer-fixtures");
  mkdirSync(fixtures);
  writeFileSync(join(fixtures, "versions.json"), JSON.stringify(versions));
  for (const version of Object.values(versions)) {
    const resources = join(root, version, "Infinitary.app/Contents/Resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "app.asar"), `the app at ${version}`);
    writeFileSync(join(resources, "self-map.json"), JSON.stringify({ commit: "a".repeat(40) }));
    execFileSync("/usr/bin/ditto", [
      "-c",
      "-k",
      "--sequesterRsrc",
      "--keepParent",
      join(root, version, "Infinitary.app"),
      join(fixtures, `Infinitary-${version}-universal.zip`),
    ]);
  }
  for (const version of [versions.alphaBefore, versions.promotedStable])
    writeFileSync(
      join(fixtures, `Infinitary-${version}-mac-universal.dmg`),
      readFileSync("packaging/build/dmg-background.svg"),
    );
  const digests: Record<string, { sha256: string; sha512: string; size: number }> = {};
  for (const name of readdirSync(fixtures).filter((name) => /\.(zip|dmg)$/.test(name))) {
    const bytes = readFileSync(join(fixtures, name));
    digests[name] = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sha512: createHash("sha512").update(bytes).digest("base64"),
      size: statSync(join(fixtures, name)).size,
    };
  }
  writeFileSync(join(fixtures, "digests.json"), JSON.stringify(digests, null, 2));
  return { fixtures, digests };
}

// INF-8488: the build job keeps its signed copies for a reuse only after its
// own installed check failed, and that check makes the tampered copy first.
// A reuse accepts only the build's exact inventory and digests, so the check
// must leave the kept folder as built: alpha run 47006533527 kept ten files,
// the tampered copy among them, and reuse run 47021114703 refused them.
it.runIf(process.platform === "darwin")(
  "makes the tampered copy for the feed and leaves the kept signed copies as built",
  async () => {
    const root = scratchDir("inf-installer-tampered-");
    const work = join(root, "installed-updates");
    mkdirSync(work);
    const { fixtures, digests } = builtFixtures(root);
    const before = Object.fromEntries(
      readdirSync(fixtures).map((name) => [name, sha256(join(fixtures, name))]),
    );

    const feed = await makeTamperedCopy(fixtures, versions.alphaAfter, work);

    expect(readdirSync(fixtures).sort()).toEqual(fixtureNames(versions));
    expect(
      Object.fromEntries(readdirSync(fixtures).map((name) => [name, sha256(join(fixtures, name))])),
    ).toEqual(before);
    await expect(verifyFixtureFiles(fixtures, versions)).resolves.toBeUndefined();

    // What the local feed serves: every signed copy, the tampered one and its honest digest.
    expect(readdirSync(feed).sort()).toEqual(
      [...Object.keys(digests), TAMPERED_COPY, "digests.json"].sort(),
    );
    for (const name of Object.keys(digests))
      expect(sha256(join(feed, name)), name).toBe(digests[name]?.sha256);
    const served = JSON.parse(readFileSync(join(feed, "digests.json"), "utf8"));
    expect(served).toMatchObject(digests);
    expect(served[TAMPERED_COPY]).toMatchObject({
      sha256: sha256(join(feed, TAMPERED_COPY)),
      size: statSync(join(feed, TAMPERED_COPY)).size,
    });
    expect(served[TAMPERED_COPY].sha256).not.toBe(
      digests[`Infinitary-${versions.alphaAfter}-universal.zip`]?.sha256,
    );
  },
);
