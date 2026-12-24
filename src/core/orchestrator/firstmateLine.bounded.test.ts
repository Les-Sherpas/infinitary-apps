import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * The rule, from INF-17128 (filed by INF-17102's crewmate): a first mate emit_card with no body
 * that names task_id, related or answering either has each carried out or is refused in words with
 * nothing written, instead of writing only the thread line. review_task_id, refused before the
 * host, is `cardTool.replyAloneReach.bounded.test.ts`'s.
 *
 * Carried out or already so: task_id naming the card's own task, by id or key; related, each task
 * it names linked from the card's record (INF-2714, the captain's "each record shows a related link
 * to my answer") and named in the receipt; answering true on a line that names the captain's
 * message, or on the first mate's own card already marked answering.
 *
 * A bounded check on the real host: eight cards, each state of the three fields below, and
 * answers_message given or left out. Two cards have no record of their own: a note of the app's,
 * and an automation's card the app took down once it listed nothing, whose thread still takes lines.
 */

const OTHER = { id: "a1000001", title: "Check the export on a second computer" };
const SECOND = { id: "a1000002", title: "Compare the two export formats" };
const ON_TASK = { id: "a1000003", title: "Shorten the export's first step" };
const CREW_TASK = { id: "a1000004", title: "Add the export's progress line" };
const MARKED_TASK = { id: "a1000005", title: "Test the export with no network" };
const UNKNOWN = "INF-404";
const LINE = "Both results are on the card above.";

/** What each card is, typed here and never read from the code: its record, whose it is, its mark. */
type Kind = { name: string; own: boolean; marked: boolean; filed: boolean; closed?: true };
const KINDS: Kind[] = [
  { name: "own answer", own: true, marked: true, filed: true },
  { name: "own note", own: true, marked: false, filed: true },
  { name: "own decision", own: true, marked: false, filed: true },
  { name: "own decision on a task", own: true, marked: false, filed: true },
  { name: "crewmate's note", own: false, marked: false, filed: true },
  { name: "crewmate's answer", own: false, marked: true, filed: true },
  { name: "app's note", own: false, marked: false, filed: false },
  { name: "automation's closed card", own: false, marked: false, filed: false, closed: true },
];

const TASK_IDS = ["absent", "own id", "own key", "other", "unknown"] as const;
const RELATED = ["absent", "one", "same twice and another", "own", "one unknown"] as const;
const ANSWERING = [undefined, false, true] as const;

type Fixture = ReturnType<typeof setup>;

const DECISION = {
  body: "<p>Harbor or Lighthouse.</p>",
  asking: true,
  actions: [
    { id: "harbor", label: "Harbor", default: true },
    { id: "lighthouse", label: "Lighthouse" },
  ],
};

async function emit(f: Fixture, input: Record<string, unknown>): Promise<string> {
  const answer = await toolsOf(f.specs).get("emit_card")?.execute("call", input);
  return answer?.content.map((part) => part.text).join("") ?? "";
}

async function shown(f: Fixture, input: Record<string, unknown>): Promise<string> {
  return (await emit(f, input)).match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
}

async function fixture(): Promise<Fixture> {
  const marked: Card = {
    ...crewCard("card-a1000005-checks", MARKED_TASK.id, "The checks passed", "<p>All four.</p>"),
    answering: true,
  };
  const f = setup({
    silent: true,
    seedTasks: [OTHER, SECOND, ON_TASK, CREW_TASK, MARKED_TASK].map((task) => ({
      ...task,
      status: "idle" as const,
    })),
    seedCards: [
      crewCard("card-a1000004-step", CREW_TASK.id, "The step is ready", "<p>One file.</p>"),
      marked,
    ],
  });
  await f.agent.converse("where do these stand?");
  return f;
}

/** Puts the kind's card up, with one line of the captain's under it; returns the ids a call names. */
async function cardOf(f: Fixture, kind: Kind): Promise<{ id: string; asked: number }> {
  const note = { title: `Where it stands: ${kind.name}`, body: "<p>Two of three are done.</p>" };
  const ids: Record<string, () => Promise<string>> = {
    "own answer": () => shown(f, { ...note, answering: true }),
    "own note": () => shown(f, note),
    "own decision": () => shown(f, { ...DECISION, title: "Which project gets the report?" }),
    "own decision on a task": () =>
      shown(f, { ...DECISION, title: "Shorten the first step now?", task_id: ON_TASK.id }),
    "crewmate's note": async () => "card-a1000004-step",
    "crewmate's answer": async () => "card-a1000005-checks",
    "app's note": async () => {
      const id = "card-claude-bypass";
      f.supervisor.cards.hostCards.raiseHostCard({ ...note, id, actions: [] }, { note: true });
      return id;
    },
    "automation's closed card": async () => {
      const id = "card-run-a1000006";
      f.supervisor.cards.put({
        id,
        author: "host",
        priority: 30,
        title: "Outside intake",
        meta: "Automation",
        body: "<p>Three issues came in.</p>",
        actions: [],
        status: "ready",
        createdAt: Date.now(),
      });
      return id;
    },
  };
  const id = (await ids[kind.name]?.()) ?? "";
  const asked = f.supervisor.cards.addMessage(id, "captain", "How do these relate?").id;
  if (kind.closed) f.supervisor.cards.takeDown(id, "no-rows-left");
  return { id, asked };
}

/** The card as the record keeps it, whether or not it is still up. */
const kept = (f: Fixture, id: string) => {
  const { title, body, taskId, answering, status } = f.supervisor.cards.stored(id) ?? {};
  return { title, body, taskId, answering, status, up: f.supervisor.cards.get(id) !== undefined };
};
const lines = (f: Fixture, id: string) =>
  f.supervisor.cards.thread(id).messages.filter((message) => message.who === "firstmate");
const relatedFrom = (f: Fixture, id: string) =>
  f.tasks.graph
    .linksFrom(id)
    .filter((link) => link.type === "related")
    .map((link) => link.toId)
    .toSorted();

describe("a first mate's line without a body that names a task or an answer", () => {
  it("carries out each of task_id, related and answering, or refuses it in words and writes nothing", async () => {
    let cases = 0;
    for (const kind of KINDS) {
      const f = await fixture();
      const { id, asked } = await cardOf(f, kind);
      const card = kept(f, id);
      expect(card, kind.name).toMatchObject({ title: expect.any(String), up: !kind.closed });
      const onTask = card.taskId ?? f.tasks.capture.taskForCard(id)?.id;
      expect(onTask !== undefined, `${kind.name} has a record`).toBe(kind.filed);
      const record = onTask ? f.tasks.get(onTask) : undefined;
      const keyOf = (taskId: string) => f.tasks.get(taskId)?.key ?? "";
      for (const taskId of TASK_IDS)
        for (const related of RELATED)
          for (const answering of ANSWERING)
            for (const answers of [true, false]) {
              if (!record && (taskId.startsWith("own") || related === "own")) continue;
              const names = {
                absent: undefined,
                "own id": record?.id,
                "own key": record?.key,
                other: OTHER.id,
                unknown: UNKNOWN,
              }[taskId];
              const refs = {
                absent: undefined,
                one: [keyOf(OTHER.id)],
                "same twice and another": [keyOf(OTHER.id), OTHER.id, keyOf(SECOND.id)],
                own: [record?.key],
                "one unknown": [keyOf(OTHER.id), UNKNOWN],
              }[related];
              const linked = {
                absent: [],
                one: [OTHER.id],
                "same twice and another": [OTHER.id, SECOND.id],
                own: [],
                "one unknown": [],
              }[related];
              const reasons = [
                ...(taskId === "other" || taskId === "unknown"
                  ? [`task_id "${names}" is not the task this card is on`]
                  : []),
                ...(related === "one unknown" ? [`unknown related task "${UNKNOWN}"`] : []),
                ...(!kind.filed && linked.length
                  ? ["this card has no task record to link related to"]
                  : []),
                ...(answering && !answers && !(kind.own && kind.marked)
                  ? ["answering marks a card as the captain's answer"]
                  : []),
              ];
              const where = `${kind.name}: task_id ${taskId}, related ${related}, answering ${answering}, answers_message ${answers}`;
              const written = lines(f, id).length;
              const call = emit(f, {
                id,
                reply: LINE,
                ...(names ? { task_id: names } : {}),
                ...(refs ? { related: refs } : {}),
                ...(answering === undefined ? {} : { answering }),
                ...(answers ? { answers_message: asked } : {}),
              });
              const said = await call.catch((caught: Error) => caught.message);
              for (const reason of reasons) expect(said, where).toContain(reason);
              expect(said.startsWith("Card refused: "), where).toBe(reasons.length > 0);
              expect(said.endsWith("Nothing was written."), where).toBe(reasons.length > 0);
              expect(lines(f, id).length - written, where).toBe(reasons.length ? 0 : 1);
              const links = reasons.length ? [] : linked;
              if (record) expect(relatedFrom(f, record.id), where).toEqual(links.toSorted());
              const receipt = `Linked to this card's record as related: ${links.map(keyOf).join(", ")}.`;
              expect(said.includes("Linked to"), where).toBe(links.length > 0);
              if (links.length) expect(said, where).toContain(receipt);
              expect(kept(f, id), `${where}: the card stays as it is`).toEqual(card);
              for (const toId of links)
                f.tasks.graph.unlink(record?.id ?? "", toId, "related", "firstmate");
              cases += 1;
            }
    }
    expect(cases).toBe(6 * 150 + 2 * 72);
  });

  for (const [mark, value] of [
    ["signs_off", true],
    ["settles", "Harbor"],
    ["puts_off", { kind: "word" }],
  ] as const)
    it(`links related beside ${mark}, and a refused task_id leaves the card up with no line`, async () => {
      const f = await fixture();
      const kind = KINDS[mark === "signs_off" ? 0 : 2] as Kind;
      const { id, asked } = await cardOf(f, kind);
      const record = f.tasks.capture.taskForCard(id)?.id ?? "";
      const call = {
        id,
        reply: LINE,
        answers_message: asked,
        related: [OTHER.id],
        [mark]: value,
      };
      await expect(emit(f, { ...call, task_id: SECOND.id })).rejects.toThrow(
        /is not the task this card is on.*Nothing was written\.$/,
      );
      expect(f.supervisor.cards.get(id)).toBeDefined();
      expect(lines(f, id)).toEqual([]);
      expect(relatedFrom(f, record)).toEqual([]);
      const said = await emit(f, call);
      expect(said).toContain(
        `Linked to this card's record as related: ${f.tasks.get(OTHER.id)?.key}.`,
      );
      expect(f.supervisor.cards.get(id)).toBeUndefined();
      expect(lines(f, id).map((line) => line.text)).toEqual([LINE]);
      expect(relatedFrom(f, record)).toEqual([OTHER.id]);
    });
});
