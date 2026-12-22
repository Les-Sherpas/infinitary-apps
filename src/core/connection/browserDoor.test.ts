import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { BROWSER_CHALLENGE_PATH, BROWSER_PAIR_PATH } from "@shared/browsers";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "../browsers/browserPairing";
import { type BrowserDoor, startBrowserDoor } from "./browserDoor";

/**
 * The browser door over real loopback sockets, from the approved plan for
 * opening the first mate in a browser: it listens only while a browser is
 * paired or a link is open, answers only its own Host and Origin, pairs one
 * browser per link, and serves the window's build and nothing beside it.
 */

type Answer = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

function ask(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((done, fail) => {
    const made = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: options.method ?? "GET",
        headers: { host: `localhost:${port}`, ...options.headers },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () =>
          done({ status: response.statusCode ?? 0, headers: response.headers, body }),
        );
      },
    );
    made.on("error", fail);
    made.end(options.body);
  });
}

function publicKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
}

let door: BrowserDoor | undefined;
let pairing: BrowserPairing | undefined;
afterEach(async () => {
  await door?.close();
  pairing?.close();
  door = undefined;
  pairing = undefined;
});

async function opened() {
  const port = await claimedPort();
  const root = scratchDir("browser-door-");
  const renderer = join(root, "renderer");
  mkdirSync(join(renderer, "assets"), { recursive: true });
  // The shape electron-vite writes for the window's page.
  writeFileSync(
    join(renderer, "index.html"),
    '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-Bx1.js"></script><link rel="stylesheet" crossorigin href="./assets/index-Cq2.css"></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(join(renderer, "assets", "index-Bx1.js"), "export {};\n");
  writeFileSync(join(root, "outside.txt"), "not the build\n");
  mkdirSync(join(root, "web"));
  writeFileSync(join(root, "web", "bridge.js"), "export {};\n");
  pairing = new BrowserPairing({ dir: join(root, "browsers") });
  door = startBrowserDoor({
    browsers: pairing,
    files: () => ({ renderer, web: join(root, "web") }),
    accept: (_request, socket) => socket.destroy(),
    allows: () => ({ here: true, network: true }),
    tailscale: () => null,
    facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.20" }),
    port,
    onProblem: () => {},
  });
  await door.reconcile();
  return { port, door, pairing };
}

const own = (port: number) => ({ origin: `http://localhost:${port}` });

describe("the browser door", () => {
  it("listens only while a link is open or a browser is paired", async () => {
    const { port, door, pairing } = await opened();
    expect(door.listening()).toEqual([]);
    const link = pairing.invite();
    await door.reconcile();
    expect(door.listening()).toContain(`127.0.0.1:${port}`);
    pairing.stop(link.handle);
    await door.reconcile();
    expect(door.listening()).toEqual([]);
  });

  it("pairs one browser per link, from its own origin only", async () => {
    const { port, pairing } = await opened();
    const { code } = pairing.invite();
    await door?.reconcile();
    const body = (key: string) => JSON.stringify({ code, publicKey: key, name: "Chrome on a Mac" });
    const json = { "content-type": "application/json" };

    const foreign = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, origin: "https://example.com" },
      body: body(publicKey()),
    });
    expect(foreign.status).toBe(403);
    const noOrigin = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: json,
      body: body(publicKey()),
    });
    expect(noOrigin.status).toBe(403);

    const first = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: body(publicKey()),
    });
    expect(first.status).toBe(201);
    expect(pairing.list()).toHaveLength(1);

    const again = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: body(publicKey()),
    });
    expect({ status: again.status, body: JSON.parse(again.body) }).toEqual({
      status: 410,
      body: { refused: "used" },
    });
    expect(pairing.list()).toHaveLength(1);

    const unknown = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: JSON.stringify({
        code: randomBytes(32).toString("base64url"),
        publicKey: publicKey(),
        name: "Safari on an iPad",
      }),
    });
    expect(unknown.status).toBe(401);
  });

  it("answers no Host but its own, so a name pointed at this computer opens nothing", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const rebound = await ask(port, "/", { headers: { host: `attacker.example:${port}` } });
    expect(rebound.status).toBe(421);
    const challenge = await ask(port, BROWSER_CHALLENGE_PATH, {
      method: "POST",
      headers: { host: `attacker.example:${port}`, origin: `http://attacker.example:${port}` },
    });
    expect(challenge.status).toBe(421);
  });

  it("gives a challenge only to its own origin", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const foreign = await ask(port, BROWSER_CHALLENGE_PATH, {
      method: "POST",
      headers: { origin: "http://localhost:3000" },
    });
    expect(foreign.status).toBe(403);
    const mine = await ask(port, BROWSER_CHALLENGE_PATH, { method: "POST", headers: own(port) });
    expect(mine.status).toBe(200);
    expect(JSON.parse(mine.body).nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("serves the page no other page may frame, and only the build's own files", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const page = await ask(port, "/pair");
    expect(page.status).toBe(200);
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(String(page.headers["content-security-policy"])).toContain("frame-ancestors 'none'");
    expect(String(page.headers["content-security-policy"])).toContain(`ws://localhost:${port}`);
    expect(page.body).toContain("/assets/index-Bx1.js");

    expect((await ask(port, "/assets/index-Bx1.js")).status).toBe(200);
    expect((await ask(port, "/web/bridge.js")).status).toBe(200);
    expect((await ask(port, "/../outside.txt")).status).toBe(404);
    expect((await ask(port, "/%2e%2e/outside.txt")).status).toBe(404);
    expect((await ask(port, "/web/../../outside.txt")).status).toBe(404);
  });
});
