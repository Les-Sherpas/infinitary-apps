/**
 * A stand-in GitHub server `githubForgeStub.ts` opens closes with the test
 * that opened it, in any file: the unit project's workers keep one module
 * cache across files (`isolate: false`), so a hook the helper registered as
 * it loaded would cover only the first file to load it in a worker, and a
 * later file's servers would stay listening after their test.
 */
import { connect } from "node:net";
import { describe, expect, it } from "vitest";
import type * as GithubForgeStub from "./githubForgeStub";

let helper: typeof GithubForgeStub;
let port = 0;

const listening = (at: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(at, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

// Loaded here, never at the top: a hook the helper registers as it loads then
// covers this suite alone, as it would cover only an earlier file in a shared
// worker, and the suite below stands for every later file.
describe("the suite that loads the helper", async () => {
  helper = await import("./githubForgeStub");

  it("loads it", () => {
    expect(helper.stub).toBeTypeOf("function");
  });
});

describe("a later suite", () => {
  it("opens a stand-in server that listens", async () => {
    const { base } = await helper.stub({});
    port = Number(new URL(base).port);
    expect(await listening(port)).toBe(true);
  });

  it("finds that server closed once its test ended", async () => {
    expect(await listening(port)).toBe(false);
  });
});
