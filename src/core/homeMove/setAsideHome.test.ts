import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DeviceView } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { SET_ASIDE_ORDER } from "@shared/setAside";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { WorkDeviceVersion } from "../placed/workDevices";
import { JOINING_FILE } from "./joinHere";
import { MOVED_AWAY_DIR } from "./record";
import { setAsideOnWork } from "./setAside";
import { startHomeSetAside } from "./setAsideHome";

/**
 * INF-17241's goal on every computer the first mate reaches, as AGENTS.md's
 * "Cover every setup" asks: the home lists what moves set aside on its own
 * computer and on each computer in reach that runs work, and Remove reaches
 * the one the person named (docs/devices.md, "What a move set aside"). The
 * computers answer with the code their work run answers with.
 */

const CHANGE = "set-aside-records";
const MOVE = "move-1";

function put(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

/** A computer's data folder holding what `MOVE` set aside there. */
function computer(name: string): { homeData: string; aside: string } {
  const homeData = join(realpathSync(scratchDir(`infinitary-set-aside-${name}-`)), "userData");
  const aside = join(homeData, MOVED_AWAY_DIR, MOVE);
  put(join(aside, "handed-over", "crewmates", "t1", "notes.md"), "notes");
  mkdirSync(join(homeData, "work"), { recursive: true });
  return { homeData, aside };
}

type Answer = (args: unknown) => Promise<unknown>;
type Device = { id: string; name: string; changes: string[]; reached: boolean; answer: Answer };

const answering = (homeData: string): Answer =>
  setAsideOnWork({
    dataDir: join(homeData, "work"),
    homeKey: "home-key",
    deleteInBackground: () => {},
  });

function home(homeData: string, devices: Device[]) {
  const asked: string[] = [];
  const named = (id: string) => devices.find((device) => device.id === id);
  const control = startHomeSetAside({
    paths: { userData: homeData, worktreeTrashDir: join(homeData, "worktree-trash") },
    devices: {
      list: () =>
        devices.map(
          ({ id, name }) => ({ id, name, kind: "mac" }) as Pick<DeviceView, "id" | "kind" | "name">,
        ),
      takeOver: () => null,
    },
    homeName: () => "Studio",
    workDevices: {
      inReach: (id) => named(id)?.reached ?? false,
      version: (id) => ({ changes: named(id)?.changes ?? [] }) as unknown as WorkDeviceVersion,
      ask: async (id, channel, args) => {
        asked.push(id);
        expect(channel).toBe(SET_ASIDE_ORDER);
        // As the link carries it: JSON both ways.
        const answer = await named(id)?.answer(JSON.parse(JSON.stringify(args)));
        return JSON.parse(JSON.stringify(answer));
      },
    },
    workspace: { deleteInBackground: () => {} },
    answerWaitMs: 50,
  });
  return { control, asked };
}

const places = (view: Awaited<ReturnType<ReturnType<typeof home>["control"]["view"]>>) =>
  view.map(({ computer: name, deviceId, move }) => [name, deviceId ?? null, move]);

describe("what moves set aside, over every computer in reach", () => {
  it("lists the first mate's own and each computer that answers, and leaves out the rest", async () => {
    const own = computer("home");
    const mini = computer("mini");
    const never = () => new Promise<never>(() => {});
    const { control, asked } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
      { id: "away", name: "Laptop", changes: [CHANGE], reached: false, answer: never },
      { id: "older", name: "Old Mac", changes: [], reached: true, answer: never },
      { id: "silent", name: "Linux box", changes: [CHANGE], reached: true, answer: never },
      {
        id: "failing",
        name: "Windows PC",
        changes: [CHANGE],
        reached: true,
        answer: () => Promise.reject(new Error("the link closed")),
      },
    ]);

    expect(places(await control.view())).toEqual([
      ["Studio", null, MOVE],
      ["Mac mini", "mini", MOVE],
    ]);
    expect(asked.sort()).toEqual(["failing", "mini", "silent"]);
  });

  it("removes the one named on its own computer, and answers what is left", async () => {
    const own = computer("home");
    const mini = computer("mini");
    const { control } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
    ]);

    expect(places(await control.remove({ deviceId: "mini", move: MOVE }))).toEqual([
      ["Studio", null, MOVE],
    ]);
    expect([existsSync(mini.aside), existsSync(own.aside)]).toEqual([false, true]);

    expect(await control.remove({ move: MOVE })).toEqual([]);
    expect(existsSync(own.aside)).toBe(false);
  });

  it("carries a computer's refusal back, with its folder untouched", async () => {
    const own = computer("home");
    const mini = computer("mini");
    // A join there that is not settled, whose undo reads the folder.
    put(
      join(mini.homeData, JOINING_FILE),
      JSON.stringify({ id: MOVE, deviceId: "service-device", paused: false }),
    );
    const { control } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
    ]);

    await expect(control.remove({ deviceId: "mini", move: MOVE })).rejects.toThrow(
      m.settingsGeneralSetAsideNeededError(),
    );
    expect(existsSync(join(mini.aside, "handed-over", "crewmates", "t1", "notes.md"))).toBe(true);
    expect((await control.view()).map(({ computer: name, needed }) => [name, needed])).toEqual([
      ["Studio", false],
      ["Mac mini", true],
    ]);
  });
});
