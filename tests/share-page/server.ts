import { createSocket, type Socket } from "node:dgram";
import { existsSync, readFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect } from "node:net";
import { extname, join, normalize } from "node:path";
import { ShareStandIn, STAND_IN_TURNSTILE_SCRIPT } from "./standIn";

/**
 * The addresses the page's browser tests serve it from (docs/card-links.md, "Testing the page"): the page at one
 * address, the card's frame at a second, and a collector at a third that records anything a card manages to send.
 * The page's bundle is built for exactly these, so they are fixed.
 */
export const SHARE_TEST = {
  pagePort: 7311,
  framePort: 7312,
  collectorPort: 7313,
  turnPort: 3478,
  page: "http://localhost:7311",
  frame: "http://127.0.0.1:7312",
  collector: "http://localhost:7313",
  turnstileScript: "http://127.0.0.1:7312/turnstile-stand-in.js",
} as const;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
};

/** The headers `_headers` names for a path, as Cloudflare's static assets apply them. */
function headersFor(rules: string, path: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let applies = false;
  for (const line of rules.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      const pattern = new RegExp(
        `^${line
          .trim()
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")}$`,
      );
      applies = pattern.test(path);
    } else if (applies) {
      const at = line.indexOf(":");
      headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return headers;
}

function serveFile(
  bundle: string,
  path: string,
  response: ServerResponse,
  rules: string,
  as = path,
): void {
  const file = normalize(join(bundle, path));
  if (!file.startsWith(bundle) || !existsSync(file)) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    ...headersFor(rules, as),
  });
  response.end(readFileSync(file));
}

/** Passes a request to the share service itself, when the tests run against it. */
function proxy(service: string, request: IncomingMessage, response: ServerResponse): void {
  const target = new URL(request.url ?? "/", service);
  const forwarded = httpRequest(
    target,
    { method: request.method, headers: { ...request.headers, host: target.host } },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  forwarded.on("error", () => {
    response.writeHead(502);
    response.end();
  });
  request.pipe(forwarded);
}

export type Hit = { kind: "http" | "udp" | "tcp"; what: string };

export type ShareServers = {
  standIn: ShareStandIn;
  hits: Hit[];
  close(): Promise<void>;
};

/**
 * Serves the built page, its frame and the collector. `service` is the share service's address when the tests run
 * against the service itself; without it the stand-in answers.
 */
export async function startShareServers(bundle: string, service?: string): Promise<ShareServers> {
  const rules = readFileSync(join(bundle, "_headers"), "utf8");
  const standIn = new ShareStandIn();
  const hits: Hit[] = [];
  const page = createServer((request, response) => {
    const path = new URL(request.url ?? "/", SHARE_TEST.page).pathname;
    if (path.startsWith("/v1/")) {
      if (service) proxy(service, request, response);
      else standIn.handle(request, response);
      return;
    }
    const pause = /^\/stand-in\/pause\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (pause?.[1] && request.method === "POST") {
      standIn.pause(pause[1]);
      response.writeHead(204);
      response.end();
      return;
    }
    if (path === "/stand-in/hits") {
      const seen = [...hits];
      if (request.method === "DELETE") hits.length = 0;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(seen));
      return;
    }
    if (path === "/stand-in/reports") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(standIn.reports));
      return;
    }
    if (path.startsWith("/c/")) return serveFile(bundle, "index.html", response, rules, path);
    serveFile(bundle, path, response, rules);
  });
  page.on("upgrade", (request, socket, head) => {
    if (!service) {
      if (!standIn.upgrade(request, socket, head)) socket.destroy();
      return;
    }
    const target = new URL(service);
    const upstream = connect(Number(target.port || 80), target.hostname, () => {
      upstream.write(
        `${request.method} ${request.url} HTTP/1.1\r\n${Object.entries({
          ...request.headers,
          host: target.host,
        })
          .map(([name, value]) => `${name}: ${String(value)}`)
          .join("\r\n")}\r\n\r\n`,
      );
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  const frame = createServer((request, response) => {
    const path = new URL(request.url ?? "/", SHARE_TEST.frame).pathname;
    if (path === "/frame.html") return serveFile(bundle, "frame.html", response, rules, path);
    if (path === "/check.html") return serveFile(bundle, "check.html", response, rules, path);
    if (path === "/turnstile-stand-in.js") {
      response.writeHead(200, { "Content-Type": TYPES[".js"] ?? "" });
      response.end(STAND_IN_TURNSTILE_SCRIPT);
      return;
    }
    // Anything else the frame's address is asked for is a card trying to load it.
    hits.push({ kind: "http", what: `frame ${request.method} ${request.url}` });
    response.writeHead(404);
    response.end();
  });
  const collector = createServer((request, response) => {
    hits.push({ kind: "http", what: `${request.method} ${request.url}` });
    response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/plain" });
    response.end("collected");
  });
  // A resource hint opens a connection and sends nothing over it, so the collector counts connections as well.
  collector.on("connection", () => hits.push({ kind: "tcp", what: "tcp connect" }));
  collector.on("upgrade", (request, socket) => {
    hits.push({ kind: "http", what: `upgrade ${request.url}` });
    socket.destroy();
  });
  const turn: Socket = createSocket("udp4");
  turn.on("message", (message) => hits.push({ kind: "udp", what: `udp ${message.length} bytes` }));
  await Promise.all([
    listen(page, SHARE_TEST.pagePort, "localhost"),
    listen(frame, SHARE_TEST.framePort, "127.0.0.1"),
    listen(collector, SHARE_TEST.collectorPort, "localhost"),
    new Promise<void>((resolve) => turn.bind(SHARE_TEST.turnPort, "127.0.0.1", resolve)),
  ]);
  return {
    standIn,
    hits,
    async close() {
      turn.close();
      await Promise.all(
        [page, frame, collector].map(
          (server) =>
            new Promise((resolve) => {
              server.closeAllConnections();
              server.close(resolve);
            }),
        ),
      );
    },
  };
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
}
