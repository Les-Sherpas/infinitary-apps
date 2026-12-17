import type { CardLinkView } from "@shared/cardLinks";
import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { useCardLinks } from "../cards/share/cardLinksView";
import { Button } from "../design";
import { PolicyLockedLine, useManagedPolicy } from "./policyLock";
import {
  ROW_GAP,
  SECTION_GAP,
  SETTINGS_QUIET_TEXT,
  SectionLabel,
  SettingError,
} from "./settingRows";

/**
 * Settings → General → Sharing's Card links (docs/card-links.md, "Open links"): every link still open, with Copy link
 * and End link. Ending one deletes its copy, votes and notes from the share service.
 */
export function CardLinksSection() {
  const view = useCardLinks();
  const policy = useManagedPolicy();
  const [ending, setEnding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!view) return null;
  const end = async (link: CardLinkView) => {
    setEnding(link.id);
    setError(null);
    try {
      const ended = await window.infinitary.cardLinks.end(link.id);
      if (!ended.ok)
        setError(
          ended.refusal === "unreachable"
            ? m.cardShareRefusedUnreachable()
            : m.cardShareRefusedUnavailable(),
        );
    } catch {
      setError(m.cardShareRefusedUnavailable());
    } finally {
      setEnding(null);
    }
  };
  return (
    <section data-card-links="" style={{ marginTop: SECTION_GAP, display: "grid", gap: ROW_GAP }}>
      <SectionLabel>{m.settingsSharingCardLinks()}</SectionLabel>
      <p style={{ margin: 0, fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
        {view.disabled ? m.settingsPolicyCardSharingOff() : m.settingsSharingCardLinksDescription()}
      </p>
      {view.disabled ? <PolicyLockedLine policy={policy} policyKey="disableCardSharing" /> : null}
      {view.links.length === 0 ? (
        <p style={{ margin: 0, fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
          {m.settingsSharingCardLinksNone()}
        </p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: ROW_GAP }}>
          {view.links.map((link) => (
            <li
              key={link.id}
              data-card-link={link.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "var(--space-3)",
              }}
            >
              <span style={{ minWidth: 0, display: "grid" }}>
                <span
                  style={{
                    fontSize: "var(--text-base)",
                    color: "var(--fg-1)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {link.title}
                </span>
                <span style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
                  {m.settingsSharingCardLinkUntil({
                    date: formatDate(link.expiresAt, { month: "long", day: "numeric" }),
                  })}
                </span>
              </span>
              <span style={{ display: "flex", gap: "var(--space-2)", flexShrink: 0 }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void navigator.clipboard.writeText(link.url).catch(() => {})}
                >
                  {m.cardShareCopyLink()}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  data-card-link-end=""
                  pending={ending === link.id}
                  disabled={ending !== null}
                  onClick={() => void end(link)}
                >
                  {m.cardShareEnd()}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <SettingError error={error} surface="card-links" />
    </section>
  );
}
