import { describe, expect, it } from "vitest";
import { ComputerBehindError } from "../connection/contractChanges";
import { PlacedCopies } from "./placedCopies";

// Intent: several accounts on one code host (docs/forge.md, "Several
// accounts on one host"). A work computer's start names the project's own
// account, and a computer too old to take that name waits for its update
// rather than starting with whichever account it has.
describe("a placed start for a project with its own code-host account", () => {
  const WORK = "github.com+ad7a3515f6bf7c08";

  function copies(changes: string[], account: () => string | undefined = () => WORK) {
    const sent: unknown[] = [];
    const placed = new PlacedCopies({
      tasks: { get: () => ({ repoId: "repo-atlas" }) },
      devices: {
        version: () => ({ changes }),
        ask: async (_deviceId: string, _channel: string, args: unknown) => {
          sent.push(args);
          return { dir: "/copies/t-atlas", branch: "fm/task-atlas", cloned: false };
        },
        takesCurrentWork: () => true,
      },
      paths: {},
      homeRepo: async () => undefined,
      projectOrigin: () => "https://github.com/octo-work/atlas.git",
      projectAccount: (repoId: string) => (repoId === "repo-atlas" ? account() : undefined),
      projects: () => ["repo-atlas"],
      deviceName: () => "the other computer",
      projectName: () => "atlas",
      broadcastEvent: () => {},
      now: () => 1,
      log: () => {},
      closeThere: async () => {},
      copyRecordThere: async () => {},
    } as never);
    return { placed, sent };
  }

  it("names the project's account to a computer that lists the change", async () => {
    const { placed, sent } = copies(["forge-accounts"]);
    await placed.prepare("device-1", "t-atlas", "repo-atlas");
    expect(sent).toEqual([
      [
        expect.objectContaining({
          task: "t-atlas",
          project: { origin: "https://github.com/octo-work/atlas.git", account: WORK },
        }),
      ],
    ]);
  });

  it("asks an older computer to update and sends it nothing", async () => {
    const { placed, sent } = copies([]);
    const refused = await placed.prepare("device-1", "t-atlas", "repo-atlas").catch((e) => e);
    expect(refused).toBeInstanceOf(ComputerBehindError);
    expect(refused.message).toBe(
      "the other computer must be updated before it can work on a project that uses one of several accounts on its code host.",
    );
    expect(sent).toEqual([]);
  });

  it("needs the update no more once the project uses no named account", async () => {
    const setting = { account: WORK as string | undefined };
    const { placed } = copies([], () => setting.account);
    const refused = await placed.prepare("device-1", "t-atlas", "repo-atlas").catch((e) => e);
    expect(refused.stillRequired?.()).toBe(true);
    setting.account = undefined;
    expect(refused.stillRequired?.()).toBe(false);
  });

  it("sends no account and starts on an older computer when the project names none", async () => {
    const { placed, sent } = copies([], () => undefined);
    await placed.prepare("device-1", "t-atlas", "repo-atlas");
    expect(sent).toEqual([
      [expect.objectContaining({ project: { origin: "https://github.com/octo-work/atlas.git" } })],
    ]);
  });
});
