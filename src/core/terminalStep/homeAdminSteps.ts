import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { isDeepStrictEqual } from "node:util";
import {
  type AdminAnswer,
  type AdminRequest,
  type AdminSource,
  type AdminStep,
  adminKeySchema,
} from "@shared/adminStep";
import { type DeviceView, isControllingComputer } from "@shared/devices";
import { ALLOW_UPDATES_LINE } from "@shared/passwordFreeUpdates";
import {
  lingerWay,
  parseRemoteLoginAddress,
  REMOTE_LOGIN_TIME_LIMIT_MS,
} from "@shared/remoteLogin";
import { type RequiredActionTerminal, TERMINAL_HOME_ID } from "@shared/terminalStep";
import { askingView } from "../askedFromAView";
import { readOwnHostKey } from "../devices/hostKey";
import type { HostCapabilities } from "../host";
import type { FseventsdCards } from "../placed/fseventsdCards";
import type { StandIns } from "../standIns";
import type { UpdateChecker } from "../update/updateChecker";
import type { TerminalSteps } from "./terminalSteps";

type Finish = (exit: number | null) => void;
type Action = { terminal: RequiredActionTerminal; start: (runId: string) => Finish };
const changed = { kind: "changed" } as const;

/** The paired connection owns the grant and receipt; it never carries administrator input or SSH output. */
export class HomeAdminSteps {
  private readonly runs = new Map<
    string,
    { view: string; kind: AdminSource["kind"]; finish: Finish }
  >();

  constructor(
    private readonly options: {
      devices: () => readonly Pick<DeviceView, "id" | "onThisMac" | "kind" | "system">[];
      showing: (id: string) => boolean;
      host: Pick<HostCapabilities, "needsLinger"> & {
        app: Pick<HostCapabilities["app"], "platform">;
      };
      standIns: Pick<StandIns, "ownSshPort" | "user" | "isolatedResources">;
      terminalSteps: Pick<TerminalSteps, "remote">;
      fileEvents: Pick<FseventsdCards, "remote">;
      updateChecker: Pick<UpdateChecker, "readPasswordFree">;
    },
  ) {}

  private controls(view: string) {
    return this.options
      .devices()
      .some((device) => device.id === view && !device.onThisMac && isControllingComputer(device));
  }

  private current(
    source: AdminSource,
    user: string,
  ): Action | undefined | Promise<Action | undefined> {
    const { host, terminalSteps, showing, fileEvents, updateChecker } = this.options;
    if ("card" in source && !showing(source.card)) return undefined;
    const line = (command: string, start: Action["start"]): Action => ({
      terminal: { command, on: [TERMINAL_HOME_ID] },
      start,
    });
    switch (source.kind) {
      case "terminal":
        return terminalSteps.remote(source);
      case "restart": {
        if (host.app.platform !== "darwin") return undefined;
        const restart = fileEvents.remote(source.card);
        return restart && line(restart.command, restart.start);
      }
      case "updates":
        if (host.app.platform !== "linux") return undefined;
        return updateChecker
          .readPasswordFree?.()
          .then((on) => (on === false ? line(ALLOW_UPDATES_LINE, () => () => {}) : undefined));
      case "linger":
        if (host.app.platform !== "linux") return undefined;
        return host
          .needsLinger?.()
          .then((needed) => (needed ? line(lingerWay(user), () => () => {}) : undefined));
    }
  }

  async ask(request: AdminRequest): Promise<AdminAnswer> {
    const view = askingView();
    if (!view || !this.controls(view)) return changed;
    if (request.kind === "finish") {
      const run = this.runs.get(request.runId);
      if (!run || run.view !== view) return changed;
      run.finish(request.exit);
      if (run.kind === "updates") await this.options.updateChecker.readPasswordFree?.();
      return { kind: "finished" };
    }
    // An owner unable to verify an offer has not granted anything. A lost
    // reply, in contrast, leaves the window unable to confirm the outcome.
    return this.offer(request, view).catch(() => changed);
  }

  private async offer(
    request: Exclude<AdminRequest, { kind: "finish" }>,
    view: string,
  ): Promise<AdminAnswer> {
    const { host, standIns } = this.options;
    const platform = host.app.platform;
    if (platform !== "darwin" && platform !== "linux" && platform !== "win32") return changed;
    const source = request.kind === "read" ? request.source : request.step.source;
    const user = standIns.user ?? userInfo().username;
    if (source.kind === "linger" && !parseRemoteLoginAddress(`${user}@localhost`)) return changed;
    if (request.kind === "read" && !(await this.current(source, user))) return changed;
    // Read the public key from this computer itself. An isolated test must never probe the person's server.
    const probe = platform !== "win32" && (!standIns.isolatedResources || standIns.ownSshPort);
    const read = probe
      ? await readOwnHostKey("127.0.0.1", standIns.ownSshPort).catch(() => null)
      : null;
    const key = adminKeySchema.safeParse(read).data ?? null;
    // A card grant must reserve the step without yielding after the final check.
    const check = this.current(source, user);
    const action = check instanceof Promise ? await check : check;
    if (!action || !this.controls(view)) return changed;
    const step: AdminStep = { source, terminal: action.terminal, user, platform, key };
    if (request.kind === "read") return { kind: "read", step };
    if (
      !key ||
      !isDeepStrictEqual(step, request.step) ||
      (source.kind === "restart" && standIns.isolatedResources)
    )
      return changed;
    const runId = randomUUID();
    const end = action.start(runId);
    // A view can disappear after the grant. Never replay it, or leave the step locked until a relaunch.
    const timeout = setTimeout(
      () => finish(null),
      source.kind === "terminal" ? REMOTE_LOGIN_TIME_LIMIT_MS + 30_000 : 180_000,
    );
    timeout.unref();
    const finish: Finish = (exit) => {
      clearTimeout(timeout);
      this.runs.delete(runId);
      end(exit);
    };
    this.runs.set(runId, { view, kind: source.kind, finish });
    return { kind: "started", runId };
  }
}
