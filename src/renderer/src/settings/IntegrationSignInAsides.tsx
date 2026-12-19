import type { IntegrationKind, IntegrationNotice } from "@shared/integrations";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button, Input } from "../design";
import { RETURN_PASTE_WORDS, type ViewMac } from "../devices/viewWords";

/**
 * A kind's notice before its sign-in (INF-949; design skill
 * `components/integrations/IntegrationRow`): what it uses and where it
 * goes, then Accept, which starts the sign-in, beside Cancel, which asks
 * nothing. It takes the focus when it opens, so it is read from the top
 * and Tab reaches Accept; it never closes by itself.
 */
export function IntegrationNoticeAside({
  kind,
  notice,
  there,
  onAccept,
  onCancel,
}: {
  kind: IntegrationKind;
  notice: IntegrationNotice;
  /**
   * On a computer that controls a first mate too old to take this sign-in
   * from here: the update it needs, in place of the accept.
   */
  there?: string;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div className="fm-connect-aside fm-forges-aside">
      <section
        ref={box}
        tabIndex={-1}
        className="fm-integrations-notice"
        data-integration-notice={kind}
        aria-labelledby={`${ids}-title`}
      >
        <div id={`${ids}-title`} className="fm-integrations-notice-title">
          {notice.title}
        </div>
        <p className="fm-integrations-notice-lead">{notice.lead}</p>
        {there && (
          <p className="fm-integrations-notice-lead" data-integration-notice-there="">
            {there}
          </p>
        )}
        {notice.groups.map((group, index) => (
          <div key={group.heading} className="fm-integrations-notice-group">
            <div id={`${ids}-${index}`} className="fm-integrations-notice-head">
              {group.heading}
            </div>
            <ul aria-labelledby={`${ids}-${index}`}>
              {group.items.map((item) => (
                <li key={item.text}>
                  {item.name && <span className="fm-integrations-notice-name">{item.name}</span>}
                  {item.text}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="fm-integrations-notice-closing">{notice.closing}</p>
        <div className="fm-forges-aside-actions">
          <Button variant="primary" size="sm" onClick={onAccept} disabled={there !== undefined}>
            {notice.accept}
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {notice.cancel}
          </Button>
        </div>
      </section>
    </div>
  );
}

/**
 * The address the browser ended on, pasted, for a sign-in whose return this
 * computer could not catch: sent to the first mate's computer, which hands
 * it to the waiting sign-in; its refusal shows under the field.
 */
export function ReturnPaste({ mac, id, name }: { mac: ViewMac; id: string; name: string }) {
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!typed.trim()) return;
    setSending(true);
    setRefusal(null);
    window.infinitary.integrations
      .signInReturn(id, typed.trim())
      .then(({ status }) => {
        if (status !== 200) setRefusal(RETURN_PASTE_WORDS.refused);
      })
      .catch((caught: unknown) =>
        setRefusal(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => setSending(false));
  };
  return (
    <form data-integration-return-paste="" onSubmit={send}>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {RETURN_PASTE_WORDS.lead(name)}
      </div>
      <div
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}
      >
        <div style={{ flex: 1, minWidth: 200 }}>
          <Input
            mono
            value={typed}
            placeholder={RETURN_PASTE_WORDS.placeholder}
            onChange={(event) => setTyped(event.target.value)}
            aria-label={RETURN_PASTE_WORDS.label(name)}
          />
        </div>
        <Button variant="primary" size="sm" type="submit" disabled={!typed.trim() || sending}>
          {RETURN_PASTE_WORDS.send(mac)}
        </Button>
      </div>
      {refusal && (
        <div
          role="alert"
          style={{ fontSize: "var(--text-sm)", color: "var(--danger)", marginTop: 8 }}
        >
          {refusal}
        </div>
      )}
    </form>
  );
}
