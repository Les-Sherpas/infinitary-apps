import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addChecked,
  closeEach,
  home,
  servers,
  standInBundle,
} from "../../../tests/helpers/remoteLoginHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SSH_SERVER_AVAILABLE, startSshServer } from "../../../tests/helpers/sshServer";

afterEach(closeEach);

describe.runIf(SSH_SERVER_AVAILABLE)("adding a computer by its address through a jump host", () => {
  // Adding by address reads the destination, not the jump that accepted its own key.
  it.each([
    { passwords: true, expected: { refusal: "unreachable", reach: { step: "route" } } },
    { passwords: false, expected: { refusal: "password-off" } },
  ])(
    "uses the destination's sign-in result when PasswordAuthentication=$passwords",
    async ({ passwords, expected }) => {
      const jump = await startSshServer({ passwords: true });
      servers.push(jump);
      const worker = await startSshServer({ passwords });
      servers.push(worker);
      const ssh = worker.ssh({
        key: "refused",
        settings: [
          "Host worker.test",
          "  HostName 127.0.0.1",
          "  ProxyJump bastion.test",
          "Host bastion.test",
          "  HostName 127.0.0.1",
          `  Port ${jump.port}`,
          `  IdentityFile ${jump.goodKey}`,
          `  UserKnownHostsFile ${jump.knownHostsFile}`,
        ],
      });
      const at = await home({
        ssh,
        bundle: standInBundle(join(scratchDir("infinitary-remote-jump-"), "started")),
      });
      await expect(addChecked(at.remote, "worker.test")).rejects.toMatchObject(expected);
    },
    15_000,
  );
});
