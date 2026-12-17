import { newShareKey, shareKeys } from "@shared/share/sealing";
import { describe, expect, it } from "vitest";
import { buttonState, pressed, type Tally, voteBook, voteState } from "./votes";

// The captain's answer "votes_shown=after" on INF-14427: someone who has not voted on a question sees how many voted,
// never how they split; once they vote they see the split. "A vote is one press on an option and counts at once.
// Pressing again takes it back. On a question that takes several answers, each tick is a vote." (the plan's spec)

const questions = [
  {
    name: "sealed",
    many: false,
    options: [
      { value: "all", label: "All" },
      { value: "title", label: "Title" },
    ],
  },
  {
    name: "places",
    many: true,
    options: [
      { value: "desk", label: "Desk" },
      { value: "phone", label: "Phone" },
    ],
  },
];
const buttons = [{ id: "approve" }, { id: "revise" }];

async function book() {
  return voteBook(await shareKeys(newShareKey()), questions, buttons);
}

describe("votes on a shared card", () => {
  it("shows only how many voted until this browser votes", async () => {
    const votes = await book();
    const sealed = votes.options.get("sealed")!;
    const tallies = new Map<string, Tally>([[sealed.get("all")!.q, { total: 3 }]]);
    const state = voteState(votes, tallies, false, { guest: 6 }).questions.sealed!;
    expect(state.shown).toBe(false);
    expect(state.line).toBe("3 votes so far. Vote to see how they split.");
  });

  it("shows the split and who it counted once this browser voted", async () => {
    const votes = await book();
    const all = votes.options.get("sealed")!.get("all")!;
    const title = votes.options.get("sealed")!.get("title")!;
    const tallies = new Map<string, Tally>([
      [all.q, { counts: { [all.o]: 2, [title.o]: 1 }, mine: all.o }],
    ]);
    const state = voteState(votes, tallies, false, { guest: 6 }).questions.sealed!;
    expect(state).toMatchObject({
      shown: true,
      counts: { all: 2, title: 1 },
      mine: ["all"],
      line: "Your vote counts.",
    });
    expect(state.acts.map((act) => act.act)).toEqual(["name", "why", "unvote"]);
    // The plan: names stay on the page; the card's frame hears only counts and marks. The page's own line names who.
    expect(voteState(votes, tallies, false, { name: "Ada", guest: 6 }).questions.sealed!.line).toBe(
      "Your vote counts.",
    );
    const approve = votes.buttons.get("approve")!;
    const foot = new Map<string, Tally>([
      [approve.q, { counts: { [approve.o]: 1 }, mine: approve.o }],
    ]);
    expect(buttonState(votes, foot, false, { guest: 6 }).line).toBe("Counted as Guest 6.");
    expect(buttonState(votes, foot, false, { name: "Ada", guest: 6 }).line).toBe("Counted as Ada.");
  });

  it("takes a vote back when its own option is pressed again, and moves it when another is", async () => {
    const votes = await book();
    const all = votes.options.get("sealed")!.get("all")!;
    const title = votes.options.get("sealed")!.get("title")!;
    const tallies = new Map<string, Tally>([[all.q, { counts: { [all.o]: 1 }, mine: all.o }]]);
    expect(pressed(votes, tallies, all)).toEqual({ t: "unvote", q: all.q });
    expect(pressed(votes, tallies, title)).toEqual({ t: "vote", q: title.q, o: title.o });
  });

  it("counts each tick of a several-answer question as its own vote", async () => {
    const votes = await book();
    const desk = votes.options.get("places")!.get("desk")!;
    const phone = votes.options.get("places")!.get("phone")!;
    expect(desk.q).not.toBe(phone.q);
    const tallies = new Map<string, Tally>([
      [desk.q, { counts: { [desk.o]: 4 }, mine: desk.o }],
      [phone.q, { total: 2 }],
    ]);
    const state = voteState(votes, tallies, false, {}).questions.places!;
    expect(state).toMatchObject({ shown: true, counts: { desk: 4, phone: 2 }, mine: ["desk"] });
  });

  it("after voting closes, shows the split where the service sent it and only the total where it did not", async () => {
    const votes = await book();
    const approve = votes.buttons.get("approve")!;
    const all = votes.options.get("sealed")!.get("all")!;
    const title = votes.options.get("sealed")!.get("title")!;
    const tallies = new Map<string, Tally>([
      [approve.q, { total: 5 }],
      [all.q, { counts: { [all.o]: 2, [title.o]: 1 }, mine: title.o }],
    ]);
    const foot = buttonState(votes, tallies, true, {});
    expect(foot).toMatchObject({ shown: false, line: "5 votes. Voting is closed.", acts: [] });
    expect(foot.counts.size).toBe(0);
    const sealed = voteState(votes, tallies, true, {}).questions.sealed!;
    expect(sealed).toMatchObject({
      shown: true,
      counts: { all: 2, title: 1 },
      mine: ["title"],
      line: "3 votes. Voting is closed.",
      acts: [],
    });
    // A question this browser never voted on: the service sends only its total, so no split shows, not zeros.
    const unvoted = voteState(votes, new Map([[all.q, { total: 3 }]]), true, {}).questions.sealed!;
    expect(unvoted).toMatchObject({ shown: false, line: "3 votes. Voting is closed.", acts: [] });
  });
});
