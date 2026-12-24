import { describe, expect, it } from "vitest";
import { HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { KEY_HIDDEN } from "../keyFormats";
import { FileKeys } from "./downloadKeys";

/**
 * The keys in a file a signed-in task browser downloads never reach its
 * crewmate (INF-4121's approved plan, the downloads part;
 * docs/task-browser.md, "A key in a download"), on made-up keys only.
 */

function read(lines: string[]): string[] {
  const keys = new FileKeys();
  return lines.map((line) => keys.line(line));
}

const draw = madeUpKeys(4_132);
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const DASHES = "-----";

/** The files sites give a key in, each around one secret of the length and letters it uses there. */
const SHAPES: { name: string; secret: () => string; file: (secret: string) => string[] }[] = [
  {
    name: "a cloud console's access key table",
    secret: () => draw(40, BASE64),
    file: (secret) => [
      "Access key ID,Secret access key",
      `${draw(20, "ABCDEFGH234567")},${secret}`,
    ],
  },
  {
    name: "a table with a hexadecimal token far below its heading",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      "User name,Token,Created",
      "ann,none,2026-12-01",
      "bob,none,2026-12-02",
      "cy,none,2026-12-03",
      `deploy,${secret},2026-12-04`,
    ],
  },
  {
    name: "an OAuth client's JSON on one line",
    secret: () => draw(24),
    file: (secret) => [
      `{"web":{"client_id":"example-app","client_secret":"${secret}","redirect_uris":["https://app.example/back"]}}`,
    ],
  },
  {
    name: "a service account's private key in JSON",
    secret: () => draw(64, BASE64),
    file: (secret) => [
      "{",
      '  "type": "service_account",',
      `  "private_key": "${DASHES}BEGIN PRIVATE KEY${DASHES}\\n${secret}\\n${DASHES}END PRIVATE KEY${DASHES}\\n",`,
      '  "client_email": "deploy@example.com"',
      "}",
    ],
  },
  {
    name: "an environment file",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["# made today", "REGION=us-west-2", `export API_SECRET=${secret}`],
  },
  {
    name: "a private key's last short line",
    secret: () => `${draw(9, BASE64)}=`,
    file: (secret) => [
      `${DASHES}BEGIN EC PRIVATE KEY${DASHES}`,
      draw(64, BASE64),
      secret,
      `${DASHES}END EC PRIVATE KEY${DASHES}`,
    ],
  },
  {
    name: "a key alone under its label",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["Your API key", "", secret],
  },
];

describe("a key in a downloaded file", () => {
  it.each(SHAPES)("is never in what the crewmate reads: $name", ({ secret, file }) => {
    for (let at = 0; at < 500; at += 1) {
      const key = secret();
      const shown = read(file(key)).join("\n");
      expect(shown).not.toContain(key);
      expect(shown).toContain(KEY_HIDDEN);
    }
  });

  it("leaves the names, headings and other values around it as they were", () => {
    const key = draw(40, BASE64);
    expect(read(["User name,Secret access key,Region", `deploy-bot,${key},us-west-2`])).toEqual([
      "User name,Secret access key,Region",
      `deploy-bot,${KEY_HIDDEN},us-west-2`,
    ]);
    expect(read(["REGION=us-west-2", `API_SECRET=${key}`])).toEqual([
      "REGION=us-west-2",
      `API_SECRET=${KEY_HIDDEN}`,
    ]);
  });

  it("leaves an ordinary export, a certificate and a package's hashes as they are", () => {
    const ordinary = [
      "Date,Order,Buyer,Total,Link",
      "2026-12-24,112-3456789-1234567,someone@example.com,42.50,https://shop.example/orders/112-3456789",
      '  "token_uri": "https://oauth2.googleapis.com/token",',
      `  "integrity": "sha512-${draw(86, BASE64)}==",`,
      `<img src="data:image/png;base64,${draw(400, BASE64)}">`,
      `${DASHES}BEGIN CERTIFICATE${DASHES}`,
      draw(64, BASE64),
      draw(64, BASE64),
      `${DASHES}END CERTIFICATE${DASHES}`,
      `ssh-rsa ${draw(372, BASE64)} someone@example.com`,
      "Commit 3f9a2b7c4d1e8f6a9b0c1d2e3f4a5b6c7d8e9f0a deployed Q3Report_Final_v2.pdf.",
    ];
    expect(read(ordinary)).toEqual(ordinary);
  });
});
