import { existsSync } from "node:fs";
import type { BuildIdentity } from "@shared/buildIdentity";
import { deviceRunsWork, type DeviceView } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { WorkDevices } from "../placed/workDevices";
import { ReleaseFacts } from "../tasks/releaseFacts";
import type { TaskProtocol } from "../tasks/taskProtocol";
import type { TaskService } from "../tasks/taskService";
import type { TagReader } from "../workspace/tagReader";
import type { AskEnding } from "./askEnding";
import { AskBoard } from "./askBoard";
import type { Ticker } from "./ticker";
import { TAG_LOOK_MS } from "./tagWaits";

/**
 * The home's Your asks (docs/task-board.md, "Your asks"): the read and the
 * release facts it carries, read again on the tag waits' cadence and with
 * the same tag reader, so one listing of a project's tags serves both.
 */
export function startHomeAsks(options: {
  tasks: TaskService;
  taskProtocol: Pick<TaskProtocol, "board" | "viewsOf">;
  ending: Pick<AskEnding, "ownWorkOf">;
  tags: Pick<TagReader, "firstTag" | "firstHoldingAt">;
  repos: { get(id: string): { path: string } | undefined };
  /** The home's version and the commit its source index names, read once. */
  homeBuild: () => { version: string; commit: string | null; build?: BuildIdentity };
  devices: () => readonly DeviceView[];
  work: Pick<WorkDevices, "version">;
  ticker: Pick<Ticker, "register" | "now">;
  broadcast: (event: FmEvent) => void;
}): { board: AskBoard; facts: ReleaseFacts; stop: () => void } {
  let home: ReturnType<typeof options.homeBuild> | undefined;
  const facts = new ReleaseFacts({
    tags: options.tags,
    builds: () => {
      home ??= options.homeBuild();
      return {
        home: {
          contract: PROTOCOL_VERSION,
          app: home.version,
          ...(home.build ? { build: home.build } : {}),
          version: home.version,
          commit: home.commit,
        },
        computers: options.devices().flatMap((device) => {
          if (!deviceRunsWork(device.kind) || device.onThisMac) return [];
          const said = options.work.version(device.id);
          if (!said) return [];
          return [
            {
              name: device.name,
              side: {
                contract: said.contract,
                ...(said.app !== undefined ? { app: said.app } : {}),
                ...(said.build ? { build: said.build } : {}),
              },
            },
          ];
        }),
      };
    },
    changed: () => board.refresh(),
  });
  const board: AskBoard = new AskBoard({
    tasks: options.tasks,
    ending: options.ending,
    board: () => options.taskProtocol.board(),
    views: (ids) => options.taskProtocol.viewsOf(ids),
    facts,
    folder: (repoId) => {
      const path = options.repos.get(repoId)?.path;
      return path && existsSync(path) ? path : undefined;
    },
    now: options.ticker.now,
    moved: (seq) => options.broadcast({ type: "task_asks", seq }),
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  const unregister = options.ticker.register("ask-releases", TAG_LOOK_MS, () => facts.look());
  return {
    board,
    facts,
    stop: () => {
      unregister();
      board.dispose();
    },
  };
}
