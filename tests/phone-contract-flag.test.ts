import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type ContractLine,
  contractLine,
  IPC_FILE,
  phoneFlag,
  VERSION_FILE,
  versionSource,
} from "../scripts/phone-contract-flag.ts";
import { PROTOCOL_VERSION, VIEW_FLOOR } from "../src/shared/protocolVersion.ts";

const versionFile = readFileSync(resolve(import.meta.dirname, "..", VERSION_FILE), "utf8");

/** The version file as it read with another version and floor, the rest unchanged. */
const withLine = (version: string, floor: number) =>
  versionFile
    .replace(
      /export const PROTOCOL_VERSION = "[^"]+";/,
      `export const PROTOCOL_VERSION = "${version}";`,
    )
    .replace(/export const VIEW_FLOOR = \d+;/, `export const VIEW_FLOOR = ${floor};`);
const lineOf = (version: string, floor: number) =>
  contractLine(withLine(version, floor)) as ContractLine;

/**
 * The phone contract flag (INF-4500's weekly audit, addition 4, which the
 * captain chose: "Flag a contract change that breaks phone views"). Seven
 * alpha cuts failed after a change moved the contract from major 14 to 15
 * and raised the view floor to 15 on purpose, and no phone build followed.
 */
describe("the phone contract flag", () => {
  it("reads the major and the view floor the version file declares", () => {
    expect(contractLine(versionFile)).toEqual({
      major: Number(PROTOCOL_VERSION.split(".")[0]),
      floor: VIEW_FLOOR,
    });
  });

  it("names the phone build when a change raises the major and the view floor", () => {
    const flag = phoneFlag(lineOf("14.0.0", 14), lineOf("15.0.0", 15));
    expect(flag).toContain("the contract's major from 14 to 15 and the view floor from 14 to 15");
    expect(flag).toContain('"The phone goes first"');
    expect(flag).toContain("after-merge step");
  });

  it("names a major that moves alone", () => {
    const flag = phoneFlag(lineOf("15.2.0", 15), lineOf("16.0.0", 15));
    expect(flag).toContain("the contract's major from 15 to 16 (");
  });

  it("says nothing for a minor version or no move", () => {
    const line = lineOf("16.0.0", 15);
    expect(phoneFlag(line, lineOf("16.1.0", 15))).toBeUndefined();
    expect(phoneFlag(line, line)).toBeUndefined();
  });

  // The version and floor left the contract's file so the window's page reads
  // them without the contract; a change's base from before still says them.
  it("reads a base commit from before the version file had its own file", () => {
    const older = new Map([[IPC_FILE, withLine("15.2.0", 15)]]);
    const newer = new Map([...older, [VERSION_FILE, withLine("16.0.0", 15)]]);
    expect(contractLine(versionSource((file) => older.get(file)) ?? "")).toEqual({
      major: 15,
      floor: 15,
    });
    expect(contractLine(versionSource((file) => newer.get(file)) ?? "")).toEqual({
      major: 16,
      floor: 15,
    });
  });
});
