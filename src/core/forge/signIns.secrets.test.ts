import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type ForgeRenewal,
  type ForgeSignInProvider,
  ForgeSignInStore,
  ForgeSignIns,
} from "./signIns";
import {
  type ForgeSignInValues,
  SIGN_IN_SEAL_SLOT,
  sealedSignInValues,
  secretsSignInValues,
} from "./signInValues";

/**
 * Intent: a sign-in where projects live keeps its lasting value out of its
 * plain file (docs/forge.md, "Where a sign-in is kept"): at the home it is
 * one hidden Secrets entry per sign-in, replaced in place by each renewal
 * and forgotten at sign-out; on a computer that runs work it is sealed under
 * a key its own native custody keeps; a file an earlier version wrote moves
 * once and renews once, so the values that sat in it stop working. Secrets
 * is the real controller over disposable custody, the store the real
 * folder, and the host a scripted GitHub that retires a refresh token and
 * the access token it issued with it on each renewal, as GitHub does.
 */

const HOST = "github.com";
const EIGHT_HOURS_S = 8 * 3600;
const START = Date.parse("2026-12-01T09:00:00.000Z");

/** An earlier version's file, as it wrote one: the token and refresh token in plain text. */
function earlierFile(root: string, record: Record<string, unknown>): string {
  const dir = join(root, HOST);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "sign-in.json");
  writeFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  return file;
}

/** A GitHub that renews: each renewal retires the refresh token it was sent and every access token before. */
function renewingGitHub(first: { token: string; refresh: string }) {
  const live = new Set([first.token]);
  let liveRefresh = first.refresh;
  let renewals = 0;
  const refreshes: string[] = [];
  const provider: ForgeSignInProvider = {
    host: HOST,
    name: "GitHub",
    start: async () => {
      throw new Error("no device flow in these tests");
    },
    wait: async () => ({ outcome: "denied" }),
    whoAmI: async (token) =>
      live.has(token)
        ? { state: "ok", login: "octo", status: 200, user: "583231" }
        : { state: "rejected", status: 401 },
    renew: async (refreshToken): Promise<ForgeRenewal> => {
      refreshes.push(refreshToken);
      if (refreshToken !== liveRefresh) return { outcome: "refused", reason: "bad_refresh_token" };
      renewals += 1;
      live.clear();
      const token = `gho_renewed_${renewals}`;
      live.add(token);
      liveRefresh = `ghr_${renewals + 1}`;
      return {
        outcome: "renewed",
        token,
        scopes: ["repo"],
        refreshToken: liveRefresh,
        expiresInS: EIGHT_HOURS_S,
        refreshExpiresInS: 15_897_600,
      };
    },
  };
  return { provider, refreshes, live: (token: string) => live.has(token) };
}

/** A GitHub Enterprise key: nothing renews it, and it stays the same token. */
function keyHost(token: string): ForgeSignInProvider {
  return {
    host: HOST,
    name: "GitHub",
    start: async () => {
      throw new Error("no device flow in these tests");
    },
    wait: async () => ({ outcome: "denied" }),
    whoAmI: async (sent) =>
      sent === token
        ? { state: "ok", login: "octo", status: 200, user: "583231" }
        : { state: "rejected", status: 401 },
  };
}

function setup(provider: ForgeSignInProvider) {
  const root = join(scratchDir("infinitary-forges-secrets-"), "forges");
  const store = new ForgeSignInStore(root);
  const secrets = integrationKeys();
  let clock = START;
  const service = (values?: ForgeSignInValues) => {
    const signIns = new ForgeSignIns({
      store,
      providers: [provider],
      projectsOn: () => 1,
      push: () => {},
      now: () => clock,
    });
    if (values) signIns.keepValuesIn(values);
    return signIns;
  };
  return {
    root,
    store,
    secrets,
    service,
    atHome: () => secretsSignInValues(secrets.keys),
    file: () => JSON.parse(readFileSync(join(root, HOST, "sign-in.json"), "utf8")),
    /** Every byte under the sign-ins' folder, to look for a value in. */
    onDisk: () =>
      everyFile(root)
        .map((path) => readFileSync(path, "utf8"))
        .join("\n"),
    hidden: async () => (await secrets.entries()).filter((entry) => !entry.discoverable),
    later: (ms: number) => {
      clock += ms;
    },
  };
}

function everyFile(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? everyFile(path) : [path];
  });
}

describe("a sign-in's lasting value at the home is a hidden Secrets entry", () => {
  it("moves an earlier version's renewing file once, then renews so the file's values stop working", async () => {
    const github = renewingGitHub({ token: "gho_from_file", refresh: "ghr_1" });
    const h = setup(github.provider);
    earlierFile(h.root, {
      token: "gho_from_file",
      refreshToken: "ghr_1",
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
      expiresAt: START + EIGHT_HOURS_S * 1000,
      refreshExpiresAt: START + 15_897_600_000,
    });
    const signIns = h.service(h.atHome());

    await signIns.move();

    const file = h.file();
    expect(file).not.toHaveProperty("token");
    expect(file).not.toHaveProperty("refreshToken");
    expect(file).toMatchObject({ login: "octo", scopes: ["repo"], renews: true });
    expect(typeof file.id).toBe("string");
    expect(typeof file.secret).toBe("string");
    const entries = await h.hidden();
    expect(entries.map((entry) => [entry.ref, entry.label])).toEqual([
      [file.secret, "GitHub sign-in: octo"],
    ]);
    // The renewal right after the move spent the file's refresh token.
    expect(github.refreshes).toEqual(["ghr_1"]);
    expect(github.live("gho_from_file")).toBe(false);
    expect(await signIns.token(HOST)).toBe("gho_renewed_1");
    expect(h.onDisk()).not.toMatch(/gho_|ghr_/);
  });

  it("renews in place: the same entry holds the new refresh token, and the access token stays in memory", async () => {
    const github = renewingGitHub({ token: "gho_from_file", refresh: "ghr_1" });
    const h = setup(github.provider);
    earlierFile(h.root, {
      token: "gho_from_file",
      refreshToken: "ghr_1",
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
      expiresAt: START + EIGHT_HOURS_S * 1000,
    });
    const signIns = h.service(h.atHome());
    await signIns.move();
    const ref = h.file().secret;

    h.later(EIGHT_HOURS_S * 1000);
    expect(await signIns.token(HOST)).toBe("gho_renewed_2");

    // The second renewal sent the refresh token the first one kept in the entry.
    expect(github.refreshes).toEqual(["ghr_1", "ghr_2"]);
    expect(h.file().secret).toBe(ref);
    expect((await h.hidden()).map((entry) => entry.ref)).toEqual([ref]);
    expect(h.onDisk()).not.toMatch(/gho_|ghr_/);
  });

  it("starts again after a restart: the first token of a run comes from a renewal of the kept value", async () => {
    const github = renewingGitHub({ token: "gho_from_file", refresh: "ghr_1" });
    const h = setup(github.provider);
    earlierFile(h.root, {
      token: "gho_from_file",
      refreshToken: "ghr_1",
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
      expiresAt: START + EIGHT_HOURS_S * 1000,
    });
    await h.service(h.atHome()).move();

    const restarted = h.secrets.restart();
    const next = h.service(secretsSignInValues(restarted));
    expect(await next.token(HOST)).toBe("gho_renewed_2");
    expect(github.refreshes).toEqual(["ghr_1", "ghr_2"]);
  });

  it("keeps a key nothing renews in its entry, and reads it once into memory", async () => {
    const h = setup(keyHost("ghp_enterprise_key"));
    earlierFile(h.root, {
      token: "ghp_enterprise_key",
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
      kind: "github",
      gitUser: "x-access-token",
    });
    await h.service(h.atHome()).move();
    expect(h.file()).not.toHaveProperty("token");
    expect(h.file()).not.toHaveProperty("renews");
    expect(h.onDisk()).not.toContain("ghp_enterprise_key");

    const next = h.service(secretsSignInValues(h.secrets.restart()));
    expect(await next.token(HOST)).toBe("ghp_enterprise_key");
    expect(await next.gitSignIn(HOST)).toEqual({
      user: "x-access-token",
      token: "ghp_enterprise_key",
    });
  });

  it("forgets the entry at sign-out", async () => {
    const h = setup(keyHost("ghp_enterprise_key"));
    earlierFile(h.root, { token: "ghp_enterprise_key", scopes: [], login: "octo", createdAt: 1 });
    const signIns = h.service(h.atHome());
    await signIns.move();
    expect(await h.hidden()).toHaveLength(1);

    signIns.signOut(HOST);

    await vi.waitFor(async () => expect(await h.hidden()).toEqual([]));
    expect(signIns.isSignedIn(HOST)).toBe(false);
  });

  it("keeps the file whole while Secrets cannot keep a value, and moves it once Secrets can", async () => {
    const h = setup(keyHost("ghp_enterprise_key"));
    earlierFile(h.root, { token: "ghp_enterprise_key", scopes: [], login: "octo", createdAt: 1 });
    const refusing: ForgeSignInValues = {
      ...h.atHome(),
      keep: async () => undefined,
    };
    const signIns = h.service(refusing);
    await signIns.move();
    expect(h.file().token).toBe("ghp_enterprise_key");
    expect(await signIns.token(HOST)).toBe("ghp_enterprise_key");

    signIns.keepValuesIn(h.atHome());
    await signIns.move();
    expect(h.file()).not.toHaveProperty("token");
    // The reference the refused try wrote is the one the value went under: one entry.
    expect((await h.hidden()).map((entry) => entry.ref)).toEqual([h.file().secret]);
  });
});

describe("a computer that runs work seals its sign-ins under its own native custody", () => {
  it("seals the lasting value in the file, under a key the custody keeps", async () => {
    const github = renewingGitHub({ token: "gho_from_file", refresh: "ghr_1" });
    const h = setup(github.provider);
    earlierFile(h.root, {
      token: "gho_from_file",
      refreshToken: "ghr_1",
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
      expiresAt: START + EIGHT_HOURS_S * 1000,
    });
    const custody = disposableCustody();
    const signIns = h.service(sealedSignInValues(custody));
    await signIns.move();

    const file = h.file();
    expect(file).not.toHaveProperty("token");
    expect(file.sealed).toMatch(/^s1\./);
    expect(custody.slots.get(SIGN_IN_SEAL_SLOT)?.length).toBe(32);
    expect(h.onDisk()).not.toMatch(/gho_|ghr_/);
    expect(await signIns.token(HOST)).toBe("gho_renewed_1");

    // A later run on this computer opens it with the same custody.
    const next = h.service(sealedSignInValues(custody));
    expect(await next.token(HOST)).toBe("gho_renewed_2");
    expect(github.refreshes).toEqual(["ghr_1", "ghr_2"]);
  });

  it("reads a seal whose key is not here as a sign-in to make again", async () => {
    const h = setup(keyHost("ghp_enterprise_key"));
    earlierFile(h.root, { token: "ghp_enterprise_key", scopes: [], login: "octo", createdAt: 1 });
    await h.service(sealedSignInValues(disposableCustody())).move();

    const elsewhere = h.service(sealedSignInValues(disposableCustody()));
    await elsewhere.checkHealth();
    expect(await elsewhere.token(HOST)).toBeUndefined();
    expect(elsewhere.stateOf(HOST)).toBe("needs_reauth");
  });

  it("moves into the home's Secrets once a first mate starts on the same computer", async () => {
    const h = setup(keyHost("ghp_enterprise_key"));
    earlierFile(h.root, { token: "ghp_enterprise_key", scopes: [], login: "octo", createdAt: 1 });
    const lock = disposableCustody();
    await h.service(sealedSignInValues(lock)).move();
    expect(h.file().sealed).toBeDefined();

    const home = h.service(secretsSignInValues(h.secrets.keys, sealedSignInValues(lock)));
    await home.move();

    expect(h.file()).not.toHaveProperty("sealed");
    expect((await h.hidden()).map((entry) => entry.ref)).toEqual([h.file().secret]);
    const next = h.service(secretsSignInValues(h.secrets.restart()));
    expect(await next.token(HOST)).toBe("ghp_enterprise_key");
  });
});
