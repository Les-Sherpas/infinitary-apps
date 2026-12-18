import { AUTOMATION_UNREADABLE, automationRuleSchema } from "@shared/automation";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { automationStoppedNote } from "./automationWords";
import { automationPage, automationRulePage } from "./phonePages";

const NOW = Date.UTC(2026, 10, 12, 18, 0);

/**
 * The phone's Settings → Automation said a rule's state and that the rules
 * cannot be read in English whatever the phone's language; both read in the
 * phone's language (docs/ios.md, "Settings pages in the computer's words").
 * Fixture: one rule in each state as the home lists them, parsed by the
 * published schema, in the list the core answers once a read fails: the
 * rules as last read, marked unreadable with the core's own reason.
 */
describe("the phone's Automation page in Arabic", () => {
  const rule = (id: string, state: string, extra: Record<string, unknown> = {}) =>
    automationRuleSchema.parse({
      id,
      name: id,
      state,
      spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
      prompt: "List the packages with a newer version and what each update changes.",
      revision: 1,
      nextFire: null,
      lastFired: null,
      captainRequested: true,
      ...extra,
    });
  const running = rule("running", "enabled", { nextFire: NOW + 3_600_000 });
  const rules = [
    running,
    rule("paused", "paused"),
    rule("draft", "draft"),
    rule("done", "completed", { spec: { kind: "once", at: NOW - 3_600_000 }, lastFired: NOW }),
  ];
  const ar = <T>(words: () => T) => inLanguage("ar", words);

  it("says that the rules cannot be read, and each stopped rule's state, in Arabic", () => {
    const page = ar(() =>
      automationPage({
        list: { state: "unavailable", reason: AUTOMATION_UNREADABLE, rules },
        home: "Studio",
      }),
    );
    expect(page.unreadable).toBe(ar(m.settingsAutomationUnreadable));
    expect(page.rules.slice(1).map((row) => row.next.value)).toEqual([
      ar(m.automationStatePaused),
      ar(m.automationStateDraft),
      ar(m.automationStateCompleted),
    ]);
  });

  it("names a running rule's state on its page in Arabic", () => {
    const page = ar(() =>
      automationRulePage({
        rule: running,
        dates: [],
        runs: [],
        projects: [],
        integrations: null,
        home: "Studio",
        now: NOW,
      }),
    );
    expect(page.state).toBe(ar(m.automationStateEnabled));
  });
});

/**
 * A rule its connection's Use on keeps out waits for Use on, not for its
 * integration to be picked again, and saving it changes nothing
 * (docs/automation.md, "Events"; docs/integrations.md, "Use on"). Fixture: an
 * event rule as the home lists it once each stop applies, with the core's
 * own `stopped` words, parsed by the published schema.
 */
describe("the phone's Automation page for a waiting event rule", () => {
  const waiting = (stopped: string, stoppedBy: "connection" | "use-on") =>
    automationRuleSchema.parse({
      id: `waiting-${stoppedBy}`,
      name: "Triage new items",
      state: "enabled",
      spec: { kind: "event", integration: "Notes", event: "note_added" },
      prompt: "Triage these: {{events}}",
      projectId: "home-site",
      revision: 2,
      nextFire: null,
      lastFired: null,
      captainRequested: true,
      stopped,
      stoppedBy,
    });
  const limited = waiting(
    "Notes's Use on lists only some projects, so a rule that listens to it needs one of them as its project. The captain changes Use on in Settings → Integrations.",
    "use-on",
  );
  const lost = waiting(
    "Its integration was removed or replaced, so it waits until its integration is picked again.",
    "connection",
  );
  const page = (rule: typeof limited) =>
    automationRulePage({
      rule,
      dates: [],
      runs: [],
      projects: [],
      integrations: null,
      home: "Studio",
      now: NOW,
    });

  it("names Use on, where it changes, and no pick again, for a rule Use on keeps out", () => {
    expect(
      automationPage({ list: { state: "ready", rules: [limited] }, home: "Studio" }).rules[0]?.when,
    ).toBe("Waiting for its integration's Use on to list its project");
    expect(page(limited).notes).toContain(
      "Its integration's Use on keeps this rule's project out, so it reads no events. Change Use on in Settings → Integrations on Studio.",
    );
  });

  it("says the same on the computer's Settings note", () => {
    expect(automationStoppedNote(limited)).toBe(
      "Its integration's Use on in Settings → Integrations keeps this rule's project out, so it reads no events until Use on lists the project or the rule moves to a listed one.",
    );
    expect(automationStoppedNote(lost)).toBe(
      "Its integration was removed or replaced, so it waits until its integration is picked again. Saving it listens to the one picked under When.",
    );
  });

  it("still says to pick the integration again for a rule whose connection was lost", () => {
    expect(
      automationPage({ list: { state: "ready", rules: [lost] }, home: "Studio" }).rules[0]?.when,
    ).toBe("Waiting for its integration to be picked again");
    expect(page(lost).notes).toContain(
      "Its integration was removed or replaced, so it waits until its integration is picked again. Pick its integration again in Settings → Automation on Studio.",
    );
  });
});
