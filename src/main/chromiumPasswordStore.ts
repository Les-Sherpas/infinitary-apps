import { hostPlatform } from "../core/platform";
import { sessionBusAddress } from "./host/desktopSleepInhibit";
import {
  choosePasswordStore,
  type PasswordStoreCommandLine,
  readDefaultKeyring,
} from "./host/linuxPasswordStore";

/**
 * Chooses Chromium's password store before Chromium reads its switches
 * (./host/linuxPasswordStore.ts): the app's window and the work mode each
 * call it before the app is ready, since either may open the task browser's
 * kept profile.
 */
export function chooseChromiumPasswordStore(
  commandLine: PasswordStoreCommandLine,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const reading = choosePasswordStore({
    platform: hostPlatform(),
    env,
    commandLine,
    read: () => readDefaultKeyring(sessionBusAddress(env)),
  });
  if (reading === "locked" || reading === "no-keyring" || reading === "unanswered")
    console.info(`[keyring] default keyring ${reading}: Chromium uses its basic password store`);
}
