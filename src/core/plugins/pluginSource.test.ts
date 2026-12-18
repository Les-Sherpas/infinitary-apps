import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { packedEntry } from "./pluginSource";

// Real `npm pack --json` output of one folder under each npm (`tests/fixtures/npm-pack/`).
const printed = (name: string) => readFileSync(`tests/fixtures/npm-pack/${name}`, "utf8");

const tokenMeter = {
  name: "@acme/token-meter",
  version: "2.0.0",
  filename: "acme-token-meter-2.0.0.tgz",
  integrity:
    "sha512-5MpzHZ++bsf2WRp444n3M/IVVPGP+0+RXANmq0/BY9UYIUTkmHts/359tUlExuZ1UljRcpS8QGeVbl1LenBxXA==",
};

describe("what npm pack printed (#1992: installs from npm failed under npm 12)", () => {
  it("reads npm 12's object keyed by package name", () => {
    expect(packedEntry(printed("npm-12.2.3-folder.json"))).toMatchObject(tokenMeter);
  });

  it("reads npm 11's array, as before", () => {
    expect(packedEntry(printed("npm-11.21.3-folder.json"))).toMatchObject(tokenMeter);
  });
});
