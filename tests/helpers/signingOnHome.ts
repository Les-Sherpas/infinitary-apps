import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "./scratchDirs";

/**
 * A HOME whose global git settings sign every commit and tag with SSH, as a
 * person's does when a password manager signs for them (#1990). Its signing
 * program is a stand-in that writes one line per call and refuses, as a
 * password manager does when its person declines, so a git that follows
 * these settings fails with exit 128 and the calls show it asked.
 */
export function signingOnHome(): {
  env: (base?: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
  signerCalls: () => string[];
} {
  const home = scratchDir("infinitary-signing-on-home-");
  const bin = join(home, "bin");
  mkdirSync(bin);
  const calls = join(home, "signer-calls.log");
  const signer = join(bin, "stand-in-ssh-sign");
  writeFileSync(
    signer,
    `#!/bin/sh\necho "$*" >> ${JSON.stringify(calls)}\necho "error: stand-in signer refused to sign" >&2\nexit 1\n`,
  );
  chmodSync(signer, 0o755);
  writeFileSync(
    join(home, ".gitconfig"),
    [
      "[user]",
      "\tname = Signing person",
      "\temail = signing@example.invalid",
      "\tsigningkey = ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHN0YW5kaW5zdGFuZGluc3RhbmRpbnN0YW5kaW4 stand-in",
      "[gpg]",
      "\tformat = ssh",
      '[gpg "ssh"]',
      `\tprogram = ${signer}`,
      "[commit]",
      "\tgpgsign = true",
      "[tag]",
      "\tgpgsign = true",
      "",
    ].join("\n"),
  );
  return {
    env: (base = process.env) => {
      const env: NodeJS.ProcessEnv = {
        ...base,
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
      };
      // It would read global settings from somewhere other than this HOME.
      delete env.GIT_CONFIG_GLOBAL;
      return env;
    },
    signerCalls: () =>
      existsSync(calls) ? readFileSync(calls, "utf8").split("\n").filter(Boolean) : [],
  };
}
