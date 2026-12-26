// A first mate's move to a worker signed in to only one of two GitHub.com accounts: the real sign-in
// services on both sides and the real `outgoingHomeMove` host closures into `signInsLine`, with every
// account and OAuth answer made up. It guards the bug where the Mac's own key for the second
// account went to the worker as its host.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CoreServices } from "../coreServices";
import { forgeSignInProviders, forgeSignInServers } from "../forge";
import { type ForgeSignInEnding, ForgeSignInStore, ForgeSignIns } from "../forge/signIns";
import { startComputerForges } from "../helper/forges";
import type { HostCapabilities } from "../host";
import type { OutgoingHost } from "./outgoing";
import { signInsLine } from "./signInsLine";
import { outgoingHomeMove } from "./wiring";

/** Two made-up GitHub.com accounts, each with the token the fake OAuth answer issues. */
const FIRST = { login: "octo", id: 583231, token: "gho_fake_first_account" };
const SECOND = { login: "octo-work", id: 7310442, token: "gho_fake_second_account" };
const ACCOUNTS = [FIRST, SECOND];

/** GitHub's device flow and `GET /user`, answered from made-up accounts. */
function fakeGitHub() {
  const approves: string[] = [];
  let codes = 0;
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json", ...headers },
    });
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname === "/login/device/code") {
      codes += 1;
      return json({
        device_code: `fake-device-${codes}`,
        user_code: `FAKE-000${codes}`,
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 0,
      });
    }
    if (url.pathname === "/login/oauth/access_token") {
      const token = approves.shift();
      return token
        ? json({ access_token: token, token_type: "bearer", scope: "repo,workflow,read:org" })
        : json({ error: "access_denied" });
    }
    if (url.pathname.endsWith("/user")) {
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      const account = ACCOUNTS.find((each) => `Bearer ${each.token}` === auth);
      return account
        ? json(
            { login: account.login, id: account.id },
            { "x-oauth-scopes": "repo, workflow, read:org" },
          )
        : new Response("{}", { status: 401 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch, approve: (token: string) => approves.push(token), codes: () => codes };
}

const noCli = { find: () => undefined, token: async () => ({ ok: false }) } as never;

describe("a second GitHub.com account the move's destination lacks", () => {
  it("reaches the window as github.com and the account's number, and only that account clears it", async () => {
    const github = fakeGitHub();
    const providers = () => forgeSignInProviders({ packaged: false, githubFetch: github.fetch });
    const servers = () => forgeSignInServers({ packaged: false, githubFetch: github.fetch });

    // The Mac: the home, signed in to both accounts through the device flow.
    const homeDir = scratchDir("repro-home-");
    const home = new ForgeSignIns({
      store: new ForgeSignInStore(join(homeDir, "forges")),
      providers: providers(),
      servers: servers(),
      cli: noCli,
      projectsOn: () => 0,
      push: () => {},
    });
    const signInHome = async (token: string) => {
      github.approve(token);
      const ended = new Promise<ForgeSignInEnding>(
        (resolve) => void home.signIn("github.com", { onEnd: resolve }),
      );
      expect(await ended).toBe("signed-in");
    };
    await signInHome(FIRST.token);
    await signInHome(SECOND.token);
    const homeRows = home.view().signIns.map(({ key, host, user, login, name }) => ({
      key,
      host,
      user,
      login,
      name,
    }));

    // The Debian worker: signed in to the first account only, through its own device flow.
    const workerDir = scratchDir("repro-worker-");
    const worker = startComputerForges({
      dataDir: workerDir,
      packaged: false,
      providers: providers(),
      servers: servers(),
      cli: noCli,
      onChange: () => {},
      clock: false,
    });
    const startWorker = async (host: string, token: string) => {
      github.approve(token);
      const outcome = await new Promise<string>((resolve) => {
        void worker.start(host, (step) => {
          if (step.kind === "ended") resolve(step.outcome);
        });
      });
      // A refused approval would leave the rows unchanged and pass the wrong-account check for nothing.
      expect(outcome).toBe("signed-in");
    };
    await startWorker("github.com", FIRST.token);

    // The home's real move host, with only the services its sign-in closures read.
    const services = {
      paths: { userData: homeDir, defaultWorkspaceDir: join(homeDir, "workspace") },
      forges: home,
      vault: { list: () => [] },
      settings: { getFirstmateModel: () => null },
      deviceSignIns: {
        signInsOf: async () => ({
          providers: [],
          accounts: [],
          quota: null,
          forges: worker.view(),
        }),
      },
      secrets: {},
      devices: { keyPinOf: () => undefined },
      leftovers: { keptJobs: () => () => {} },
    } as unknown as CoreServices;
    const hostCaps = { app: { packaged: false, version: "0.8.21-alpha.260" } } as HostCapabilities;
    const move = outgoingHomeMove(
      services,
      hostCaps,
      () => {},
      () => {},
    );
    const host = (move as unknown as { host: OutgoingHost }).host;
    const line = await signInsLine(host, "debian", "Debian worker");

    const second = homeRows.find((row) => row.login === SECOND.login);
    expect(second?.key).toMatch(/^github\.com\+[a-z0-9]{8,32}$/);
    const SECOND_MISSING = [
      { host: "github.com", account: String(SECOND.id), name: `GitHub (${SECOND.login})` },
    ];
    expect(line.missing?.forges).toEqual(SECOND_MISSING);

    // Wrong account: the first account approving the worker's github.com flow again renews its
    // own row, and the line still names the second account.
    await startWorker("github.com", FIRST.token);
    expect(worker.view().signIns.map((row) => row.login)).toEqual(["octo"]);
    expect((await signInsLine(host, "debian", "Debian worker")).missing?.forges).toEqual(
      SECOND_MISSING,
    );

    // The second account approving the worker's own device flow adds it beside the first, and
    // the line no longer names it.
    await startWorker("github.com", SECOND.token);
    expect(
      worker
        .view()
        .signIns.map((row) => row.login)
        .sort(),
    ).toEqual(["octo", "octo-work"]);
    expect(await signInsLine(host, "debian", "Debian worker")).toEqual({ gaps: [] });
    worker.close();
  });
});
