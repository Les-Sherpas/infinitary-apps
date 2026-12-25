import { constants as cryptoConstants } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { Server as NetServer, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { createSecureContext } from "node:tls";
import { socketPeerAddress } from "../tailscale/callerTag";
import type { PairedDevices } from "./connectionTypes";
import { checkWhileWaiting, REQUEST_CHECKS_IDLE_MS } from "./requestChecks";

// The signature algorithms a request for a device's key names. macOS's curl
// (LibreSSL 3.3.6), with which a Mac being added reaches this home, reads at
// most 32 and ends the handshake with a decode error past that: OpenSSL 4
// (Node 26) names 33 of its own, adding SLH-DSA and SM2 to these 20, which
// OpenSSL 3.5 (Node 24) names. BoringSSL, Electron's, refuses the list,
// having no ML-DSA or ed448, so the app keeps its own nine; an OpenSSL
// without ML-DSA refuses it too and keeps its own list, as before.
const CLIENT_KEY_SIGALGS = [
  "mldsa65",
  "mldsa87",
  "mldsa44",
  "ecdsa_secp256r1_sha256",
  "ecdsa_secp384r1_sha384",
  "ecdsa_secp521r1_sha512",
  "ed25519",
  "ed448",
  "ecdsa_brainpoolP256r1tls13_sha256",
  "ecdsa_brainpoolP384r1tls13_sha384",
  "ecdsa_brainpoolP512r1tls13_sha512",
  "rsa_pss_pss_sha256",
  "rsa_pss_pss_sha384",
  "rsa_pss_pss_sha512",
  "rsa_pss_rsae_sha256",
  "rsa_pss_rsae_sha384",
  "rsa_pss_rsae_sha512",
  "rsa_pkcs1_sha256",
  "rsa_pkcs1_sha384",
  "rsa_pkcs1_sha512",
].join(":");
let clientKeySigalgs: { sigalgs?: string } | undefined;
function clientKeySignatures(): { sigalgs?: string } {
  if (!clientKeySigalgs) {
    try {
      createSecureContext({ sigalgs: CLIENT_KEY_SIGALGS });
      clientKeySigalgs = { sigalgs: CLIENT_KEY_SIGALGS };
    } catch {
      clientKeySigalgs = {};
    }
  }
  return clientKeySigalgs;
}

// TLS 1.3 only, with the key it is given - the home's own for devices,
// the door's own for the local door - on every address including
// loopback: a device checks the key before it sends anything, and
// shows its own, which pairing reads. No session is resumed, so every
// connection shows both keys again.
// The local door asks for no client key: its folder's key admits.
const tlsWith = (identity: { key: string; cert: string }, asksClientKey: boolean) => ({
  key: identity.key,
  cert: identity.cert,
  requestCert: asksClientKey,
  ...(asksClientKey ? clientKeySignatures() : {}),
  rejectUnauthorized: false,
  secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
  minVersion: "TLSv1.3" as const,
  handshakeTimeout: 10_000,
  headersTimeout: 10_000,
  requestTimeout: 10_000,
  connectionsCheckingInterval: REQUEST_CHECKS_IDLE_MS,
});
export async function bindConnectionListener({
  host,
  at,
  identity,
  devices,
  remoteOff,
  remoteServers,
  remoteSockets,
  request,
  upgrade,
}: {
  host: string;
  at: number;
  identity: { key: string; cert: string };
  devices: PairedDevices | undefined;
  remoteOff: () => boolean;
  remoteServers?: Set<NetServer>;
  remoteSockets?: Set<Socket>;
  request: (request: IncomingMessage, response: ServerResponse) => void;
  upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
}): Promise<{ server: NetServer; port: number }> {
  // Connections the front handed on whose handshake has not finished, by
  // address and port: a TLS socket whose handshake failed no longer
  // knows its address, so the front, which read it first, says it.
  const handshaking = new Set<string>();
  // A reset's old key is shown to an address that asks for it
  // (`identityFor`, docs/reset.md, "Computers out of reach"): TLS picks
  // its key before the device says anything that names the key it
  // expects, so the choice is made on the bare socket, by its address,
  // and the socket is handed to the TLS listener that shows that key.
  const choosing = devices?.identityFor;
  const serve = (shown: { key: string; cert: string }) => {
    const made = createServer(tlsWith(shown, devices !== undefined), (req, response) => {
      if (devices && remoteOff()) req.socket.destroy();
      else request(req, response);
    });
    made.on("upgrade", upgrade);
    checkWhileWaiting(made, 1_000);
    if (devices?.noticed || devices?.abandoned)
      made.on("secureConnection", (socket) => {
        handshaking.delete(`${socketPeerAddress(socket)}|${socket.remotePort}`);
        devices.noticed?.(socket, shown.cert);
      });
    // Node starts a server's header and request timers only when it
    // listens, and one behind the front never does.
    if (choosing) made.emit("listening");
    return made;
  };
  const tls = serve(identity);
  const shownBy = new Map<string, Server>([[identity.cert, tls]]);
  const server: NetServer = choosing
    ? new KeyFront(shownBy, (socket) => {
        if (remoteOff()) {
          socket.destroy();
          return;
        }
        const address = socketPeerAddress(socket);
        const other = devices?.identityFor?.(address);
        const shown = other ?? identity;
        let listener = shownBy.get(shown.cert);
        if (!listener) {
          listener = serve(shown);
          shownBy.set(shown.cert, listener);
        }
        if (devices?.abandoned) {
          const at = `${address}|${socket.remotePort}`;
          handshaking.add(at);
          socket.once("close", () => {
            if (handshaking.delete(at)) devices?.abandoned?.(address, shown.cert);
          });
        }
        listener.emit("connection", socket);
      })
    : tls;
  if (remoteServers && remoteSockets) {
    server.prependListener("connection", (socket: Socket) => {
      if (remoteOff()) {
        socket.destroy();
        return;
      }
      remoteSockets.add(socket);
      socket.once("close", () => remoteSockets.delete(socket));
    });
    server.once("close", () => remoteServers.delete(server));
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port: at }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  remoteServers?.add(server);
  const where = server.address();
  return { server, port: where && typeof where === "object" ? where.port : at };
}

/**
 * The listener that picks which key a connection is shown and hands it to the
 * TLS listener showing that key (`identityFor`); those never listen
 * themselves, so closing it closes them too.
 */
class KeyFront extends NetServer {
  constructor(
    private readonly shownBy: ReadonlyMap<string, Server>,
    handOn: (socket: Socket) => void,
  ) {
    super(handOn);
  }

  override close(callback?: (error?: Error) => void): this {
    for (const listener of this.shownBy.values()) listener.close();
    return super.close(callback);
  }
}
