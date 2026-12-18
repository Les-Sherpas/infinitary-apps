import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { AccountVault } from "./accountVault";
import { appPiAccountBackend } from "./appPiAccountBackend";
import { catalogRefreshesSettled } from "./modelRuntime";
import { type AuthInteractionBridge, PiAuthService } from "./piAuth";

/**
 * Outside issue #1975: OpenCode Go renamed DeepSeek V4.1 Flash in place,
 * from "1017" to "1214" under the same ID, and pi.dev's catalog followed,
 * yet Settings, Intelligence, Models kept the name pi-ai bundles. That
 * board names a Pi model by the quota catalog (`catalogModels`), which let
 * a runtime holding no OpenCode Go credential, and so no pi.dev overlay for
 * it, name the model first.
 *
 * The app's own vault, Pi backend and base runtime run here; only the
 * network is stood in. pi.dev answers the opencode-go catalog it served on
 * 2026-12-18. A Grok key account is added before the OpenCode Go one, so
 * its runtime, which bundles OpenCode Go's models too but fetches no
 * overlay for them, comes first among the accounts' runtimes.
 *
 * A later Pi may bundle the 1214 name itself, so the stand-in also renames
 * DeepSeek V4 Pro to a name no bundle carries, under a Last-Modified no
 * bundle reaches (Pi drops an overlay older than its bundle): that rename
 * is the guard.
 */

const REAL_CATALOG: { id: string; name: string }[] = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "pidevOpenCodeGoCatalog.json"), "utf8"),
);
const RENAMED_GUARD = "deepseek-v4-pro";
const GUARD_NAME = "DeepSeek V4 Pro renamed on pi.dev stand-in";
const CATALOG = JSON.stringify(
  REAL_CATALOG.map((model) =>
    model.id === RENAMED_GUARD ? { ...model, name: GUARD_NAME } : model,
  ),
);
const CATALOG_LAST_MODIFIED = "Fri, 31 Dec 9999 23:59:59 GMT";

function standInNetwork(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.host === "pi.dev" && url.pathname === "/api/models/providers/opencode-go")
      return new Response(CATALOG, {
        status: 200,
        headers: { "content-type": "application/json", "last-modified": CATALOG_LAST_MODIFIED },
      });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

function pastesKey(key: string): AuthInteractionBridge {
  return { prompt: async () => key, notify: () => {}, openExternal: async () => {} };
}

describe("#1975: a model pi.dev renamed in place", () => {
  afterEach(async () => {
    await catalogRefreshesSettled();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("takes pi.dev's name in the quota catalog the Models board reads", async () => {
    vi.stubEnv("PI_OFFLINE", undefined);
    vi.stubGlobal("fetch", standInNetwork());
    const paths = appPathsFor(scratchDir("infinitary-1975-"));
    const auth = await PiAuthService.create(paths);
    const vault = AccountVault.create(paths, { pi: appPiAccountBackend(paths.modelsPath, {}) });
    await vault.warm();
    await vault.add("xai", "api_key", pastesKey("xai-stand-in-key"));
    await vault.add("opencode-go", "api_key", pastesKey("sk-stand-in-key"));
    await catalogRefreshesSettled();

    const names = new Map(
      auth
        .catalogModels(vault.piModelRuntimes())
        .filter((model) => model.provider === "opencode-go")
        .map((model) => [model.id, model.name]),
    );

    expect(names.get("deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash 1214");
    expect(names.get(RENAMED_GUARD)).toBe(GUARD_NAME);
  }, 30_000);
});
