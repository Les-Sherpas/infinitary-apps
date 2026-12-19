import { describe, expect, it } from "vitest";
import { choosePasswordStore, type KeyringReading } from "./linuxPasswordStore";

// Intent: #1954 - a locked keyring held the task browser's kept profile on a
// Linux computer with no display. Chromium gets its basic store where the
// keyring could not give its key without a prompt, and keeps its own choice
// everywhere else. The Linux probe (linuxPasswordStore.test.ts) reads each
// reading from a real gnome-keyring; this file owns what each reading chooses.

function choose(
  reading: KeyringReading,
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; given?: string[] } = {},
) {
  const switches = [...(options.given ?? [])];
  let reads = 0;
  const answer = choosePasswordStore({
    platform: options.platform ?? "linux",
    env: options.env ?? { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
    commandLine: {
      hasSwitch: (name) => switches.some((given) => given.startsWith(`${name}=`)),
      appendSwitch: (name, value) => switches.push(`${name}=${value}`),
    },
    read: () => {
      reads += 1;
      return reading;
    },
  });
  return { answer, switches, reads };
}

describe("Chromium's password store on Linux", () => {
  it.each(["locked", "no-keyring", "unanswered"] as const)(
    "starts Chromium with its basic store when the keyring reads %s",
    (reading) => {
      expect(choose(reading)).toEqual({
        answer: reading,
        switches: ["password-store=basic"],
        reads: 1,
      });
    },
  );

  it.each(["unlocked", "no-store"] as const)(
    "leaves Chromium's own choice when the keyring reads %s",
    (reading) => {
      expect(choose(reading)).toEqual({ answer: reading, switches: [], reads: 1 });
    },
  );

  it("keeps a store named at launch and never reads the keyring", () => {
    expect(choose("locked", { given: ["password-store=gnome-libsecret"] })).toEqual({
      answer: undefined,
      switches: ["password-store=gnome-libsecret"],
      reads: 0,
    });
  });

  it("leaves KDE, where Chromium keeps its key in KWallet, unread", () => {
    expect(choose("locked", { env: { XDG_CURRENT_DESKTOP: "KDE" } })).toEqual({
      answer: undefined,
      switches: [],
      reads: 0,
    });
  });

  it.each(["darwin", "win32"] as const)(
    "reads no keyring on %s, whose store never prompts this way",
    (platform) => {
      expect(choose("locked", { platform })).toEqual({ answer: undefined, switches: [], reads: 0 });
    },
  );
});
