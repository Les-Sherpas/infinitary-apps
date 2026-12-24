import { once } from "node:events";
import { connect } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startDeviceControl } from "../scripts/android-device-control.ts";
import { startPhoneHome } from "./helpers/phoneHome";
import { scratchDir } from "./helpers/scratchDirs";

let home: Awaited<ReturnType<typeof startPhoneHome>>;
let device: Awaited<ReturnType<typeof startDeviceControl>>;

// A cold home boots the database and personal workspace; the tests' five seconds are for their own requests.
beforeAll(async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  for (const name of ["INFINITARY_CONNECTION_LOOPBACK_PORT", "INFINITARY_DNS_SD"])
    vi.stubEnv(name, process.env[name]);
  device = await startDeviceControl();
  home = await startPhoneHome(scratchDir("infinitary-phone-control-answer-"));
}, 60_000);

afterAll(async () => {
  try {
    device?.server.close();
    await home?.close();
  } finally {
    vi.unstubAllEnvs();
  }
});

/** Asks as the Android journeys' `home` does, the head and then the body as writes of their own, the body held `heldMs`. */
async function askHeadFirst(url: string, heldMs: number) {
  const target = new URL(url);
  const socket = connect(Number(target.port), target.hostname);
  socket.setNoDelay(true);
  let answer = "";
  let failure: string | undefined;
  socket.on("data", (chunk) => {
    answer += chunk.toString();
  });
  socket.on("error", (error: NodeJS.ErrnoException) => {
    failure = error.code ?? error.message;
  });
  const closed = once(socket, "close").catch(() => {});
  await once(socket, "connect");
  socket.write(
    `POST ${target.pathname} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n`,
  );
  await pause(heldMs);
  const beforeBody = answer;
  socket.write("{}");
  await closed;
  return { beforeBody, answer, failure };
}

// INF-17321: SceneTierJourney twice got no answer from scene-drift-card, once as an empty one and once as a reset. The
// control answered without reading the request's body and closed, so the body's arrival reset the connection. The hold is
// how long a control that does not wait has to answer early and fail here; one that waits passes after any hold.
test.each([
  ["a control that reads no body", () => `${home.url}/scene-drift-card`, 200],
  ["a home asked with another home's token", () => new URL("/other/state", home.url).href, 404],
  ["the emulator's control", () => `http://127.0.0.1:${device.port}/rotate`, 404],
])("%s answers once the request's body is in, and ends without a reset", async (_, url, status) => {
  const { beforeBody, answer, failure } = await askHeadFirst(url(), 300);
  expect(beforeBody).toBe("");
  expect(answer).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `));
  expect(failure).toBeUndefined();
});
