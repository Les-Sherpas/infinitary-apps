import type { HomeUpdate } from "@shared/homeUpdate";
import type { ThisMac } from "@shared/thisMac";
import type { UpdateChannel } from "@shared/update";
import { create } from "zustand";
import { isView, type ViewMac } from "../devices/viewWords";

/**
 * The first mate's computer's update as a window that controls it reads it
 * (docs/view.md, "Updating the first mate's computer"): one store, so the
 * row in Settings → General, the top-right notice and the Check for updates
 * command and menu item read and press the same thing.
 */
type State = {
  update: HomeUpdate | null;
  /** A pressed Check for updates is reading on that computer. */
  checking: boolean;
  /** The last pressed check did not reach that computer's release source. */
  checkFailed: boolean;
  /** A failed channel change, the one problem the Update channel row shows. */
  channelProblem: string | null;
  /** A channel change is being asked. */
  channelBusy: boolean;
  /** The notice's Update was pressed: the row in Settings, once drawn, reads again and asks first. */
  armPending: boolean;
};

export const useHomeUpdateState = create<State>(() => ({
  update: null,
  checking: false,
  checkFailed: false,
  channelProblem: null,
  channelBusy: false,
  armPending: false,
}));

/**
 * The window controls a first mate's computer that leads updates from here
 * (`home-update-check`): its update notice, Check for updates and the app
 * menu's Check for Updates act on that computer, never on this one.
 */
export function homeLeads(thisMac: ThisMac | null): thisMac is ViewMac {
  return isView(thisMac) && thisMac.homeUpdates === true && thisMac.homeUpdateChecks === true;
}

/** The notice's Update: the row in Settings asks first, as its own Update does. */
export function askHomeUpdate(): void {
  useHomeUpdateState.setState({ armPending: true });
}

let reading = 0;
let pressed: Promise<void> | null = null;

/** Reads that computer's update; an unanswered read keeps what was known and answers null. */
export async function readHomeUpdate(): Promise<HomeUpdate | null> {
  const own = ++reading;
  try {
    const update = await window.infinitary.update.home.status();
    if (own === reading) useHomeUpdateState.setState({ update });
    return update;
  } catch {
    return null;
  }
}

/**
 * Restart and Try again on this computer's own row and notice: its own
 * Update and restart, which on a window that controls another gets that
 * computer's exact version (`ownInstallUnderHome`). Asked here rather than of
 * the home, which refuses a window that may only read across a version split.
 */
export async function installHomeVersion(): Promise<void> {
  await window.infinitary.update.install().catch(() => {});
  await readHomeUpdate();
}

/** Keeps a reading the row got from a press, such as Update or Update later. */
export function heardHomeUpdate(update: HomeUpdate): void {
  reading++;
  useHomeUpdateState.setState({ update });
}

/**
 * Check for updates on that computer: it reads its release source now, and a
 * second press joins the check already reading. A check whose answer is no
 * newer than the one before, or that is not answered, failed: the known
 * update stays offered.
 */
export function checkHomeUpdate(): Promise<void> {
  if (pressed) return pressed;
  const before = useHomeUpdateState.getState().update?.checkedAt;
  useHomeUpdateState.setState({ checking: true, checkFailed: false });
  pressed = (async () => {
    const own = ++reading;
    try {
      const update = await window.infinitary.update.home.check();
      const failed =
        update.checkedAt === undefined || (before !== undefined && update.checkedAt <= before);
      if (own === reading) useHomeUpdateState.setState({ update, checkFailed: failed });
    } catch {
      if (own === reading) useHomeUpdateState.setState({ checkFailed: true });
    } finally {
      pressed = null;
      useHomeUpdateState.setState({ checking: false });
    }
  })();
  return pressed;
}

/** Sets that computer's update channel, which every computer follows. */
export async function chooseHomeChannel(channel: UpdateChannel): Promise<void> {
  useHomeUpdateState.setState({ channelBusy: true, channelProblem: null });
  reading++;
  try {
    const update = await window.infinitary.update.home.setChannel(channel);
    useHomeUpdateState.setState({ update, channelBusy: false });
  } catch (caught) {
    useHomeUpdateState.setState({
      channelBusy: false,
      channelProblem: caught instanceof Error ? caught.message : String(caught),
    });
  }
}
