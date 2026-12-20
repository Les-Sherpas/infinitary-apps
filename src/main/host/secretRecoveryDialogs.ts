import type { HostSecretsRecovery, RecoveryPaths } from "@core/host";
import * as m from "@shared/i18n/messages.generated";
import { dialog } from "electron";
import { frontWindows } from "../windows";
import { readSecretRecoveryFiles, saveSecretRecoveryFiles } from "./secretRecoveryFiles";

/**
 * This program's own pickers over its front window, for a backup's two new
 * files or a restore's two files: their paths, `cancelled` when the person
 * closed one, or `no-window` when this program has no window to show them over.
 * The renderer supplies neither paths nor file contents.
 */
export async function chooseSecretRecoveryPaths(
  step: "save" | "restore",
): Promise<RecoveryPaths | "cancelled" | "no-window"> {
  const window = frontWindows()[0];
  if (!window || window.isDestroyed()) return "no-window";
  if (step === "save") {
    const archive = await dialog.showSaveDialog(window, {
      title: m.secretsArchiveSaveTitle(),
      message: m.secretsArchiveSaveMessage(),
      defaultPath: "Secrets.infinitary-recovery",
      properties: ["createDirectory", "dontAddToRecent"],
    });
    if (archive.canceled || !archive.filePath) return "cancelled";
    const key = await dialog.showSaveDialog(window, {
      title: m.secretsKeySaveTitle(),
      message: m.secretsKeySaveMessage(),
      defaultPath: "Secrets.infinitary-recovery-key",
      properties: ["createDirectory", "dontAddToRecent"],
    });
    if (key.canceled || !key.filePath) return "cancelled";
    return { archive: archive.filePath, key: key.filePath };
  }
  const archive = await dialog.showOpenDialog(window, {
    title: m.secretsArchiveOpenTitle(),
    properties: ["openFile", "dontAddToRecent"],
  });
  if (archive.canceled || !archive.filePaths[0]) return "cancelled";
  const key = await dialog.showOpenDialog(window, {
    title: m.secretsKeyOpenTitle(),
    properties: ["openFile", "dontAddToRecent"],
  });
  if (key.canceled || !key.filePaths[0]) return "cancelled";
  return { archive: archive.filePaths[0], key: key.filePaths[0] };
}

const atPaths: NonNullable<HostSecretsRecovery["atPaths"]> = {
  save: (destinations) => (files) => saveSecretRecoveryFiles(destinations, files),
  read: async (sources) => {
    const files = await readSecretRecoveryFiles(sources);
    if (!files) throw new Error("Recovery files could not be read.");
    return files;
  },
};

/** Native-only file selection over this program's own window. */
export function createSecretRecoveryDialogs(): HostSecretsRecovery {
  return {
    async chooseSave() {
      const paths = await chooseSecretRecoveryPaths("save");
      if (paths === "no-window") return paths;
      return paths === "cancelled" ? undefined : atPaths.save(paths);
    },
    async chooseRestore() {
      const paths = await chooseSecretRecoveryPaths("restore");
      if (paths === "no-window") return paths;
      return paths === "cancelled" ? undefined : atPaths.read(paths);
    },
    atPaths,
  };
}
