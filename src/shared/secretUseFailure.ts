import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";

/**
 * Why a protected run failed, from a closed list Infinitary works out itself
 * (docs/secrets.md, "Why a run failed"): the system refused to start it
 * (`not-started`, with its error code), a signal ended it, or its error output held a
 * string only Infinitary knows - its own task command's no-channel lines, a
 * missing file beside the run's private copy, a file argument's read-only
 * copy with exit 126, or the private copy itself. Never output text.
 */
export const secretUseFailureSchema = z.union([
  z.strictObject({
    reason: z.literal("not-started"),
    code: z.enum(["ENOENT", "EACCES", "ENOEXEC", "other"]),
  }),
  z.strictObject({
    reason: z.literal("signal"),
    signal: z.string().regex(/^SIG[A-Z0-9]{2,12}$/),
  }),
  z.strictObject({
    reason: z.enum(["task-command", "missing-beside", "read-only-copy", "names-copy"]),
  }),
]);
export type SecretUseFailure = z.infer<typeof secretUseFailureSchema>;

/** The Use history's words for why a run failed (docs/secrets.md, "Why a run failed"). */
export function secretFailureWords(failure: SecretUseFailure): string {
  switch (failure.reason) {
    case "not-started":
      return m.settingsSecretsFailedNotStarted();
    case "signal":
      return m.settingsSecretsFailedSignal({ signal: failure.signal });
    case "task-command":
      return m.settingsSecretsFailedTaskCommand();
    case "missing-beside":
      return m.settingsSecretsFailedMissingBeside();
    case "read-only-copy":
      return m.settingsSecretsFailedReadOnlyCopy();
    case "names-copy":
      return m.settingsSecretsFailedNamesCopy();
  }
}
