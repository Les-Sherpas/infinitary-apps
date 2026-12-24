import { type DeviceView, deviceRunsWork } from "@shared/devices";
import {
  SET_ASIDE_ORDER,
  type SetAsideRemove,
  type SetAsideThere,
  type SetAsideView,
  setAsideOrders,
} from "@shared/setAside";
import { DeviceOutOfReachError } from "../connection/connection";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { AppPaths } from "../paths";
import type { WorkDevices } from "../placed/workDevices";
import type { WorkspaceService } from "../workspace/workspaceService";
import { SetAsideFolders } from "./setAside";

/** Computers that list and remove what a move set aside there (`set-aside-records.md`). */
const SET_ASIDE_RECORDS = contractChange("set-aside-records");

/** How long the row waits for one computer's answer, past that computer's own wait for its sizes; a later read asks it again. */
const ANSWER_WAIT_MS = 10_000;

/** One computer whose folders the row lists and removes the same way. */
type Place = {
  on: Pick<SetAsideView[number], "deviceId" | "computer">;
  list(): Promise<SetAsideThere[]>;
  remove(move: string): Promise<unknown>;
};

/** Settings → General's row of what moves set aside, over every computer in reach. */
export type SetAsideControl = {
  view(): Promise<SetAsideView>;
  /** Removes one folder for good on its computer; refused while something still needs it. */
  remove(folder: SetAsideRemove): Promise<SetAsideView>;
};

/** Home wiring for what moves and joins set aside (docs/devices.md, "What a move set aside"). */
export function startHomeSetAside({
  paths,
  devices,
  homeName,
  workDevices,
  workspace,
  answerWaitMs = ANSWER_WAIT_MS,
}: {
  paths: Pick<AppPaths, "userData" | "worktreeTrashDir">;
  devices: {
    list(): readonly Pick<DeviceView, "id" | "kind" | "name">[];
    takeOver(): string | null;
  };
  homeName: () => string;
  workDevices: Pick<WorkDevices, "ask" | "inReach" | "version">;
  workspace: Pick<WorkspaceService, "deleteInBackground">;
  answerWaitMs?: number;
}): SetAsideControl {
  const folders = new SetAsideFolders({
    homeData: paths.userData,
    trashDir: paths.worktreeTrashDir,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    takeOver: () => devices.takeOver(),
    homeKey: () => null,
  });
  const ask = async (deviceId: string, remove?: string): Promise<SetAsideThere[]> =>
    setAsideOrders[SET_ASIDE_ORDER].response.parse(
      await workDevices.ask(deviceId, SET_ASIDE_ORDER, [remove === undefined ? {} : { remove }]),
    ).folders;
  const askInTime = async (deviceId: string): Promise<SetAsideThere[]> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<SetAsideThere[]>((resolve) => {
      timer = setTimeout(() => resolve([]), answerWaitMs);
    });
    const asked = ask(deviceId).catch((caught: unknown) => {
      console.warn("[devices] a computer did not say what moves set aside there:", caught);
      return [];
    });
    return Promise.race([asked, late]).finally(() => clearTimeout(timer));
  };
  /** Each computer that can answer now, by the id a folder of it names: none for the first mate's own. */
  const places = (): Map<string | undefined, Place> =>
    new Map<string | undefined, Place>([
      [
        undefined,
        {
          on: { computer: homeName() },
          list: () => folders.list(),
          remove: (move) => folders.remove(move),
        },
      ],
      ...devices
        .list()
        .filter(
          ({ id, kind }) =>
            deviceRunsWork(kind) &&
            workDevices.inReach(id) &&
            listsChange(workDevices.version(id)?.changes, SET_ASIDE_RECORDS),
        )
        .map(({ id, name }): [string, Place] => [
          id,
          {
            on: { deviceId: id, computer: name },
            list: () => askInTime(id),
            remove: (move) => ask(id, move),
          },
        ]),
    ]);
  const view = async (): Promise<SetAsideView> => {
    const found = [...places().values()].map(async ({ on, list }) =>
      (await list()).map((folder) => ({ ...folder, ...on })),
    );
    return (await Promise.all(found)).flat();
  };
  return {
    view,
    remove: async ({ deviceId, move }) => {
      const place = places().get(deviceId);
      if (!place) throw new DeviceOutOfReachError();
      await place.remove(move);
      return view();
    },
  };
}
