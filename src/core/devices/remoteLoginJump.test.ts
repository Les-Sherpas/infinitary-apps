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
import { SSH_FAILED, SshMaster } from "./ssh";
import { sshRefusal } from "./sshRefusal";

afterEach(closeEach);

describe.runIf(SSH_SERVER_AVAILABLE)("signing in by address through a jump host", () => {
  // Add, Join and Set up by address must refuse the same route alike (docs/devices.md, "The password, once").
  it.each([
    { passwords: true, refusal: "unreachable", reach: { step: "route" } },
    { passwords: false, refusal: "password-off", reach: undefined },
  ])(
    "uses the destination's sign-in result when PasswordAuthentication=$passwords",
    async ({ passwords, refusal, reach }) => {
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
      const address = "worker.test";
      await expect(addChecked(at.remote, address)).rejects.toMatchObject({ refusal, reach });
      const answer = { refused: refusal, ...(reach ? { reach } : {}) };
      await expect(at.remote.linkAt(address, { reach: true, route: true })).resolves.toEqual(
        answer,
      );
      await expect(at.remote.homeAt(address, { route: true })).resolves.toEqual({
        ...answer,
        step: "sign-in",
      });

      const trusted = at.pairing.sshOptions(address);
      if (!trusted) throw new Error("Add did not remember the destination's check line.");
      const kept = new SshMaster({
        ssh,
        address,
        options: trusted,
        command: ["true"],
        onLine: () => {},
      });
      try {
        const ended = await kept.exited;
        expect(ended.code).toBe(SSH_FAILED);
        expect(sshRefusal(ended.notes)).toBe("key-refused");
      } finally {
        await kept.stop();
      }
    },
    15_000,
  );
});
