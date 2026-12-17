import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { archive, writeArchive } from "../../scripts/build-share-page";
import { SHARE_TEST } from "./server";
import { SHARE_TEST_DIR } from "./setup";

/**
 * The goal's "The release build adds the page as a versioned bundle with its checksum" and "Never indexed": the page
 * this suite runs is the bundle the build made, and the archive the release uploads holds it, byte for byte the same
 * each time, beside its checksum.
 */

const bundle = join(SHARE_TEST_DIR, "page");

/** The names in a tar archive, read from its 512-byte headers. */
function names(tar: Buffer): string[] {
  const found: string[] = [];
  for (let at = 0; at + 512 <= tar.length; ) {
    const name = tar
      .subarray(at, at + 100)
      .toString("ascii")
      .replace(/\0.*$/s, "");
    if (!name) break;
    const size = Number.parseInt(tar.subarray(at + 124, at + 136).toString("ascii"), 8);
    found.push(name);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return found;
}

test("the release archive holds the whole page, the same bytes each time, with its checksum", () => {
  test.skip(test.info().project.name !== "chromium-desktop", "one engine reads the files");
  const first = archive(bundle);
  expect(archive(bundle).equals(first)).toBe(true);
  const inside = names(gunzipSync(first));
  for (const part of ["index.html", "frame.html", "check.html", "_headers"])
    expect(inside).toContain(part);
  expect(inside.some((name) => name.startsWith("assets/") && name.endsWith(".js"))).toBe(true);
  expect(inside.some((name) => name.startsWith("fonts/") && name.endsWith(".woff2"))).toBe(true);
  const into = mkdtempSync(join(tmpdir(), "share-page-archive-"));
  try {
    const written = writeArchive(bundle, into, "1.2.3");
    expect(written.name).toBe("share-page-1.2.3.tar.gz");
    const bytes = readFileSync(join(into, written.name));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(readFileSync(join(into, `${written.name}.sha256`), "utf8")).toBe(
      `${sha256}  share-page-1.2.3.tar.gz\n`,
    );
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
});

test("every part of the page is served never to be indexed, each under its own policy", async ({
  request,
}) => {
  test.skip(test.info().project.name !== "chromium-desktop", "one engine reads the headers");
  const page = await request.get(`${SHARE_TEST.page}/c/AAAAAAAAAAAAAAAAAAAAAA`);
  expect(page.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  // Share rounds in WebKit left a first visit blank: this header makes WebKit swap processes (WebKit bug 325840).
  expect(page.headers()["cross-origin-opener-policy"]).toBeUndefined();
  expect(await page.text()).toContain(
    '<meta name="robots" content="noindex, nofollow, noarchive">',
  );
  const policy = page.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain(
    `frame-src ${SHARE_TEST.frame}/frame.html ${SHARE_TEST.frame}/check.html;`,
  );
  const frame = await request.get(`${SHARE_TEST.frame}/frame.html`);
  expect(frame.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  expect(frame.headers()["x-dns-prefetch-control"]).toBe("off");
  expect(frame.headers()["content-security-policy"]).toContain(
    `frame-ancestors ${SHARE_TEST.page}`,
  );
  const check = await request.get(`${SHARE_TEST.frame}/check.html`);
  expect(check.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  expect(check.headers()["content-security-policy"]).toContain(
    `frame-ancestors ${SHARE_TEST.page}`,
  );
  expect(await check.text()).toContain(`content="${SHARE_TEST.page}"`);
});
