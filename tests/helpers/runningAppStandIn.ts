import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo, Server } from "node:net";
import { join } from "node:path";
import { AXI_KEY_HEADER } from "../../src/core/axi/protocol";
import { type OpenLocalDoor, openLocalDoor } from "../../src/core/connection/localDoor";
import { createKeyIdentity } from "../../src/core/devices/identity";
import { LOCAL_DOOR_FOLDER } from "../../src/shared/connection";

export type RunningAppStandIn = {
  /** The task channel a crewmate's shell names: its address and the file holding its key. */
  readonly channel: { readonly address: string; readonly keyFile: string };
  /** Each request that carried the task channel's key or a door's key. */
  readonly reached: readonly string[];
  close(): Promise<void>;
};

/**
 * A running app on loopback as the launchers reach it: a task channel, and the person's local
 * door written into each of `dataFolders` with the app's own door files. Only a request carrying
 * the channel's key or a door's key counts as reaching it, since those are the only requests the
 * app acts on; a listener on a port the system picked is also dialled by other tests' clients
 * still reaching for a listener that closed on that port (`claimedPort.ts`).
 */
export async function runningAppStandIn(
  root: string,
  dataFolders: readonly string[],
): Promise<RunningAppStandIn> {
  const reached: string[] = [];
  const key = randomBytes(32).toString("hex");
  const keyFile = join(root, "task-channel.key");
  writeFileSync(keyFile, `${AXI_KEY_HEADER}: ${key}\n`, { mode: 0o600, flag: "wx" });
  const channel = createHttpServer((request, response) => {
    if (request.headers[AXI_KEY_HEADER] === key)
      reached.push(`task channel ${request.method} ${request.url}`);
    response.end("1\n");
  });
  const doors: OpenLocalDoor[] = [];
  const identity = createKeyIdentity("Stand-in local door");
  const door = createHttpsServer(
    { key: identity.key, cert: identity.cert, minVersion: "TLSv1.3" },
    (request, response) => {
      if (doors.some((open) => open.admits(request)))
        reached.push(`local door ${request.method} ${request.url}`);
      response.end("1\n");
    },
  );
  const listening = async (server: Server) => {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const channelAddress = await listening(channel);
  const doorAddress = await listening(door);
  for (const data of dataFolders)
    doors.push(openLocalDoor(join(data, LOCAL_DOOR_FOLDER), doorAddress, identity.cert));
  return {
    channel: { address: channelAddress, keyFile },
    reached,
    async close() {
      for (const open of doors) open.close();
      await Promise.all(
        [channel, door].map((server) => {
          server.closeAllConnections();
          return new Promise((done) => server.close(done));
        }),
      );
    },
  };
}
