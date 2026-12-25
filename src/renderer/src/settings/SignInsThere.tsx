import type { SignInsMissing } from "@shared/homeMove";
import * as m from "@shared/i18n/messages.generated";
import { useShellStore } from "../app/store";
import { Button } from "../design";

/**
 * A sign-in on another computer, started from this window: a provider's in
 * Settings, Subscriptions, in that computer's group, a host's where
 * projects live in Settings, Integrations. Settings starts it there.
 */
export function signInThere(
  deviceId: string,
  to: { providerId: string } | { host: string; account?: string | undefined },
): void {
  useShellStore.setState(
    "providerId" in to
      ? {
          view: "settings",
          settingsSection: "subscriptions",
          accountArrival: { group: deviceId, providerId: to.providerId },
        }
      : {
          view: "settings",
          settingsSection: "integrations",
          pendingDeviceForgeSignIn: {
            deviceId,
            host: to.host,
            ...(to.account ? { account: to.account } : {}),
          },
        },
  );
}

/**
 * One button per sign-in a computer lacks, under the line that names them,
 * in the move's Ready list and the Ready to take over list.
 */
export function SignInsThere({ deviceId, missing }: { deviceId: string; missing: SignInsMissing }) {
  if (!missing.providers.length && !missing.forges.length) return null;
  return (
    <div className="fm-devices-aside-actions">
      {missing.providers.map((provider) => (
        <Button
          key={provider.id}
          variant="ghost"
          size="sm"
          onClick={() => signInThere(deviceId, { providerId: provider.id })}
        >
          {m.settingsDevicesStandbySignInThere({ name: provider.name })}
        </Button>
      ))}
      {missing.forges.map((forge) => (
        <Button
          key={`${forge.host}#${forge.account ?? ""}`}
          variant="ghost"
          size="sm"
          onClick={() => signInThere(deviceId, { host: forge.host, account: forge.account })}
        >
          {m.settingsDevicesStandbySignInThere({ name: forge.name })}
        </Button>
      ))}
    </div>
  );
}
