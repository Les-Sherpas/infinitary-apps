import { usedOn } from "@shared/accountUseOn";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationView } from "@shared/integrations";
import { useEffect, useState } from "react";
import { SettingRow } from "./settingRows";

/**
 * The connections limited by Use on that this project's work may reach
 * (docs/integrations.md, "Use on"), for the project's page; undefined while
 * no connection is limited, when every connection serves every project.
 */
export function projectIntegrationNames(
  integrations: readonly IntegrationView[],
  projectId: string,
): string[] | undefined {
  const limited = integrations.filter((row) => row.useOn !== undefined || row.useOnUnread);
  if (limited.length === 0) return undefined;
  return limited
    .filter((row) => !row.useOnUnread && usedOn(row.useOn, projectId))
    .map((row) => row.name);
}

/**
 * The project's Integrations row, read only, beside its Accounts row: it
 * shows only once a connection is limited, and the setting itself changes
 * only from the connection's row.
 */
export function ProjectIntegrations({ projectId }: { projectId: string }) {
  const [integrations, setIntegrations] = useState<readonly IntegrationView[]>([]);
  useEffect(() => {
    let live = true;
    void window.infinitary.integrations.list().then(
      (view) => {
        if (live) setIntegrations(view.integrations);
      },
      () => {},
    );
    const off = window.infinitary.integrations.onChange((view) =>
      setIntegrations(view.integrations),
    );
    return () => {
      live = false;
      off();
    };
  }, []);
  const allowed = projectIntegrationNames(integrations, projectId);
  if (!allowed) return null;
  return (
    <SettingRow
      id="project-integrations"
      title={m.settingsProjectsIntegrations()}
      description={m.settingsProjectsIntegrationsDescription()}
      detail={
        <div
          data-project-integrations=""
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", marginTop: 4 }}
        >
          {allowed.length > 0 ? formatList(allowed) : m.settingsProjectsIntegrationsNone()}
        </div>
      }
      control={null}
    />
  );
}
