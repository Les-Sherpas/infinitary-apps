import { describe, expect, it } from "vitest";
import {
  deviceChipOf,
  MAC_VERSION_ARG,
  macVersionArgument,
  macVersionFromArgv,
  majorVersion,
  platformArgument,
  platformProfile,
} from "./platform";

describe("desktop platform adapters", () => {
  it("keeps Mac shell and native login behavior", () => {
    expect(platformProfile("darwin")).toEqual({
      platform: "darwin",
      mac: true,
      windows: false,
      loginShell: "/bin/zsh",
      nativeLoginItem: true,
      system: "macos",
    });
  });
  it("starts Linux without a Mac shell or unsupported login-item API", () => {
    expect(platformProfile("linux")).toEqual({
      platform: "linux",
      mac: false,
      windows: false,
      loginShell: "/bin/sh",
      nativeLoginItem: false,
      system: "linux",
    });
  });
  it("says no system or chip the device record has no word for", () => {
    expect(platformProfile("freebsd").system).toBeNull();
    expect(deviceChipOf("arm64")).toBe("arm64");
    expect(deviceChipOf("x64")).toBe("x64");
    expect(deviceChipOf("ia32")).toBeNull();
  });
});

/**
 * #1936: the page names the Accessibility page a Mac's macOS keeps Reduce
 * motion on, so main hands the page the macOS major version it reads.
 */
describe("a Mac's macOS version on the page", () => {
  it("hands the page the major version of Electron's reading", () => {
    // process.getSystemVersion() on a Mac running macOS 27.2.
    expect(majorVersion("27.2.0")).toBe(27);
    expect(macVersionFromArgv([platformArgument("darwin"), macVersionArgument(27)])).toBe(27);
    expect(majorVersion("12.7.6")).toBe(12);
  });

  it("hands none where there is no reading", () => {
    // Plain Node has no getSystemVersion, and a desktop other than a Mac's passes no argument.
    expect(majorVersion(undefined)).toBeNull();
    expect(macVersionFromArgv([platformArgument("linux")])).toBeNull();
    expect(macVersionFromArgv([MAC_VERSION_ARG])).toBeNull();
  });
});
