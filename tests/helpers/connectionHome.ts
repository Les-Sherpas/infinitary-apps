import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { PAIR_PATH } from "@shared/connection";
import type { DeviceGrant, DeviceKind } from "@shared/devices";
import { HOME_CAPABILITIES, PROTOCOL_VERSION } from "@shared/ipc";
import { onTestFinished } from "vitest";
import {
  type ConnectionOptions,
  type HomeConnection,
  startConnection,
} from "../../src/core/connection/connection";
import { claimLink, type DeviceKey, pinnedSocket } from "../../src/core/devices/dial";
import { createKeyIdentity } from "../../src/core/devices/identity";
import { DevicePairing, type DevicePairingOptions } from "../../src/core/devices/pairing";
import type { CoreDispatch } from "../../src/core/dispatcher";
import { CoreEventBus } from "../../src/core/events";
import { claimedPort } from "./claimedPort";
import { beatOnRunningTime } from "./runningBeat";
import { scratchDir } from "./scratchDirs";

/**
 * The home's connection with the real event bus, the real pairing over a
 * scratch folder, and a stand-in core behind `dispatch`, for the connection's
 * own tests (src/core/connection/connection.test.ts, its connection.*.test.ts siblings and localDoor.test.ts):
 * each closes when its test ends. Its heartbeat runs on the time the worker
 * ran (`beatOnRunningTime`), since the tests' devices share its process.
 */

export function standInCore() {
  const asked: { channel: string; args: unknown; actor: unknown }[] = [];
  const dispatch = (async (channel, args, actor) => {
    asked.push({ channel, args, actor });
    if (channel === "inf:app:healthcheck")
      return {
        ok: true,
        version: "9.9.9",
        platform: "test-os",
        protocolVersion: PROTOCOL_VERSION,
        capabilities: [...HOME_CAPABILITIES],
      };
    if (channel === "inf:work:progress") return { text: "Noted." };
    throw new Error(`Rejected ${channel}: malformed request`);
  }) as CoreDispatch;
  return { dispatch, asked, events: new CoreEventBus() };
}

export { answersAt } from "./answersAt";

/**
 * Closes `connection` when the running test ends; a test that starts a
 * connection of its own passes it here. Each is registered on its test, never
 * as this module loads: the unit project's workers share one module cache
 * across files (`isolate: false`), so a hook added at load would run only in
 * the first file to load this helper, and a later file's connections would
 * beat on, landing their heartbeat's timer on another test's fake clock.
 */
export function closeWhenTestEnds(connection: HomeConnection): void {
  onTestFinished(() => connection.close());
}

export async function home(
  options: Partial<Omit<ConnectionOptions, "devices">> & {
    pairing?: Omit<DevicePairingOptions, "dir">;
  } = {},
) {
  const { pairing: pairingOptions, ...connectionOptions } = options;
  const core = standInCore();
  const devicesDir = join(scratchDir("infinitary-connection-"), "devices");
  const pairing = new DevicePairing({
    dir: devicesDir,
    onProblem: () => {},
    ...pairingOptions,
  });
  // A test's finished hooks run newest first, so its connection closes before this pairing goes.
  onTestFinished(() => pairing.dispose());
  const port = options.port ?? (await claimedPort());
  const connection = startConnection({
    ...core,
    beatEvery: beatOnRunningTime,
    ...connectionOptions,
    devices: pairing,
    port,
  });
  closeWhenTestEnds(connection);
  const at = `127.0.0.1:${port}`;
  return {
    ...core,
    pairing,
    devicesDir,
    connection,
    port,
    at,
    link: (kind: DeviceKind = "view") => pairing.invite({ kind, at }).link,
    join: async (kind: DeviceKind = "view", name = "Test Mac"): Promise<DeviceGrant> => {
      const { link } = pairing.invite({ kind, at });
      await connection.settled();
      return claimLink(link, { kind, name, ...(kind === "work" ? { user: ANOTHER_USER } : {}) });
    },
  };
}

/**
 * A computer that runs work dials these homes from loopback, so it runs as a
 * user other than the one this process runs as, as another user on the
 * home's own Mac would (docs/helper.md).
 */
export const ANOTHER_USER = { name: "builder", uid: (process.getuid?.() ?? 0) + 1 };

export const changed = (events: CoreEventBus) => events.emit("inf:models:changed", { ok: true });

/**
 * Posts to `/pair` over a pinned socket, the way a device would but with any
 * body or header, showing a fresh key of its own unless told which or none.
 */
export async function postPair(
  at: string,
  key: string,
  request: {
    method?: string;
    contentType?: string;
    origin?: string;
    body?: string;
    device?: DeviceKey | null;
    chunked?: boolean;
  },
): Promise<{ status: number; body: string }> {
  const device = request.device === undefined ? createKeyIdentity("Device") : request.device;
  const socket = await pinnedSocket({ address: at }, key, device);
  const [host, port] = at.split(":");
  return new Promise((resolve, reject) => {
    const asked = httpsRequest(
      {
        host,
        port: Number(port),
        method: request.method ?? "POST",
        path: PAIR_PATH,
        headers: {
          ...(request.contentType === undefined
            ? { "content-type": "application/json" }
            : request.contentType
              ? { "content-type": request.contentType }
              : {}),
          ...(request.origin ? { origin: request.origin } : {}),
        },
        createConnection: () => socket,
      },
      (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    asked.on("error", reject);
    if (request.chunked && request.body) {
      asked.write(request.body);
      asked.end();
    } else asked.end(request.body);
  });
}
