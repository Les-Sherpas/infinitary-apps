import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { formOf, saveOf } from "../../renderer/src/settings/automationWords";
import { automationRuleOf } from "../automationViews";
import { IntegrationSettingsStore, IntegrationsService, standInIntegration } from "../integrations";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { TaskService } from "../tasks/taskService";
import { PutOffs, waitThroughAutomation } from "./putOffs";
import { Scheduler } from "./scheduler";
import { integrationEvents, withTaskEvents } from "./taskEvents";

/**
 * An Automation rule on a connection limited by Use on (INF-14501's approved
 * plan, part 4: "An Automation rule needs a project on the list";
 * docs/automation.md, "Events"): the rule's project is the work its events
 * reach, so a rule with none or another is refused when saved, and a rule
 * the limit leaves out later reads nothing until it is back on the list.
 */

function setup() {
  const root = scratchDir("fm-automation-use-on-");
  const items = join(root, "items.jsonl");
  writeFileSync(items, "");
  const integrations = new IntegrationsService({
    bindings: [standInIntegration({ dir: root })],
    store: new IntegrationSettingsStore(join(root, "integrations")),
  });
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db);
  let now = Date.UTC(2026, 11, 17, 17, 0);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: (wake, origin) => inbox.enqueue(FIRSTMATE_RECIPIENT, wake, undefined, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: withTaskEvents({ resolve: () => undefined }, integrationEvents(integrations)),
  });
  const id = integrations.view().integrations[0]?.id as string;
  const limit = (projects: string[] | null) => integrations.configure(id, { useOn: projects });
  const arrive = (itemId: string, summary: string) =>
    appendFileSync(items, `${JSON.stringify({ id: itemId, summary })}\n`);
  const tick = async () => {
    now += 60_000;
    scheduler.tick(now);
    await scheduler.settled();
  };
  const rule = (project?: string) =>
    scheduler.create(
      { kind: "event", integration: "Stand-in", event: "item_arrived" },
      "Triage these: {{events}}",
      true,
      "Triage new items",
      project,
    );
  const delivered = () => inbox.allFor(FIRSTMATE_RECIPIENT).length;
  const tasks = new TaskService({ db, strict: true, now: () => now });
  return { scheduler, limit, arrive, tick, rule, delivered, db, tasks, now: () => now };
}

describe("an Automation rule on a connection limited by Use on", () => {
  it("is refused with no project or another project, naming the setting, and saves in a listed project", () => {
    const { limit, rule } = setup();
    limit(["acme-api"]);
    const words =
      "Stand-in's Use on lists only some projects, so a rule that listens to it needs one of them as its project. The captain changes Use on in Settings → Integrations.";
    expect(() => rule()).toThrow(words);
    expect(() => rule("home-site")).toThrow(words);
    expect(rule("acme-api").projectId).toBe("acme-api");
  });

  it("reads nothing once the limit leaves its project out, and reads again once it is back", async () => {
    const { scheduler, limit, arrive, tick, rule, delivered } = setup();
    const saved = rule("home-site");
    await tick();
    limit(["acme-api"]);
    arrive("m1", "From Ada: Release notes ready");
    await tick();
    expect(delivered()).toBe(0);
    // docs/automation.md, "Events": Settings and the rule's stopped say why a rule waits.
    expect(scheduler.stopped(scheduler.rule(saved.id))).toBe(
      "Stand-in's Use on lists only some projects, so a rule that listens to it needs one of them as its project. The captain changes Use on in Settings → Integrations.",
    );
    limit(null);
    await tick();
    expect(delivered()).toBe(1);
    expect(scheduler.stopped(scheduler.rule(saved.id))).toBeUndefined();
  });

  it("refuses moving a rule to a project off the list", () => {
    const { scheduler, limit, rule } = setup();
    const saved = rule("acme-api");
    limit(["acme-api"]);
    expect(() => scheduler.update(saved.id, { projectId: "home-site" })).toThrow("Use on");
    expect(() => scheduler.update(saved.id, { projectId: "" })).toThrow("Use on");
  });

  it("keeps a From now on tick on a rule the limit leaves waiting", () => {
    const { scheduler, limit, rule } = setup();
    const saved = rule("home-site");
    limit(["acme-api"]);
    const updated = scheduler.update(saved.id, { standingStarts: { reproduce: "start" } });
    expect(updated.standingStarts).toEqual({ reproduce: "start" });
  });

  it("keeps a Settings save of a rule the limit leaves waiting, in the shape Settings sends it", () => {
    // Settings > Automation saves saveOf(formOf(rule)), which sends the rule's spec every time
    // and reconnect only for a lost connection; docs/automation.md, "Events", says any edit
    // but a move or a repoint still lands.
    const { scheduler, limit, rule } = setup();
    const saved = rule("home-site");
    limit(["acme-api"]);
    const view = automationRuleOf({ scheduler }, scheduler.rule(saved.id));
    expect(view.stoppedBy).toBe("use-on");
    const request = saveOf({ ...formOf(view), prompt: "Sort these: {{events}}" });
    if (typeof request === "string") throw new Error(request);
    expect(request.reconnect).toBeUndefined();
    // The fields the inf:automation:save handler passes (automationHandlers.ts).
    const updated = scheduler.update(saved.id, {
      name: request.name,
      spec: request.spec,
      prompt: request.prompt,
      projectId: request.projectId ?? null,
      ...(request.reconnect ? { reconnect: true } : {}),
    });
    expect(updated.prompt).toBe("Sort these: {{events}}");
    expect(() =>
      scheduler.update(saved.id, {
        spec: request.spec,
        prompt: "Sort: {{events}}",
        reconnect: true,
      }),
    ).toThrow("Use on");
  });

  it("refuses a put-off card's wait on a limited connection when the card is emitted, since its rule has no project", () => {
    const { scheduler, limit, db, tasks, now } = setup();
    const putOffs = new PutOffs({ now, tasks, cardStore: new CardStore(db), raise: () => {} });
    waitThroughAutomation(putOffs, scheduler, tasks);
    const until = { kind: "event" as const, integration: "Stand-in", event: "item_arrived" };
    expect(() => putOffs.check(until)).not.toThrow();
    limit(["acme-api"]);
    expect(() => putOffs.check(until)).toThrow(
      "Stand-in's Use on lists only some projects, so a rule that listens to it needs one of them as its project.",
    );
  });
});
