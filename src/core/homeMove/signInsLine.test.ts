import { describe, expect, it } from "vitest";
import { signInsLine } from "./signInsLine";
import { HOME_MOVE_WORDS } from "./words";

// The bug this guards: a first mate moved onto a computer with none of its sign-ins stopped
// answering with no word before the move. The Ready list says so before Move now and offers each sign-in there.
describe("the move's Ready list note on sign-ins", () => {
  const signedIn = {
    providers: () => [
      { id: "anthropic-claude", name: "Claude" },
      { id: "openai-codex", name: "Codex" },
    ],
    forges: () => [{ host: "github.com", name: "GitHub" }],
  };
  const line = (chosen: string | null, there: { providers: string[]; forges: string[] } | null) =>
    signInsLine(
      { ...signedIn, firstMateProvider: () => chosen, signInsThere: async () => there },
      "mini",
      "Mac mini",
    );

  it("warns when the destination holds no subscription and no model is chosen, offering each sign-in there", async () => {
    expect(await line(null, { providers: [], forges: [] })).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          tone: "warn",
          text: `${HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub"])} ${HOME_MOVE_WORDS.firstMateStops("Mac mini", ["Claude", "Codex"])}`,
        },
      ],
      missing: {
        providers: [
          { id: "anthropic-claude", name: "Claude" },
          { id: "openai-codex", name: "Codex" },
        ],
        forges: [{ host: "github.com", name: "GitHub" }],
      },
    });
  });

  it("warns for a chosen model's provider the destination lacks, though it holds another", async () => {
    expect(
      await line("openai-codex", { providers: ["anthropic-claude"], forges: ["github.com"] }),
    ).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          tone: "warn",
          text: `${HOME_MOVE_WORDS.signInAgain("Mac mini", ["Codex"])} ${HOME_MOVE_WORDS.firstMateStops("Mac mini", ["Codex"])}`,
        },
      ],
      missing: { providers: [{ id: "openai-codex", name: "Codex" }], forges: [] },
    });
  });

  it("names a lacking sign-in without the warning while the first mate keeps answering there", async () => {
    const kept = await line("anthropic-claude", {
      providers: ["anthropic-claude"],
      forges: ["github.com"],
    });
    expect(kept.gaps).toEqual([
      { id: "sign-ins", level: "notes", text: HOME_MOVE_WORDS.signInAgain("Mac mini", ["Codex"]) },
    ]);
  });

  it("gives no warning and nothing to start from a destination that has not said what it holds", async () => {
    expect(await line("openai-codex", null)).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          text: HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub"]),
        },
      ],
    });
  });

  // Guards the bug where a further account's key, random per computer, went to the destination as its host.
  describe("a second account on one host", () => {
    const home = {
      providers: () => [],
      forges: () => [
        { host: "github.com", user: "583231", name: "GitHub (octo)" },
        { host: "github.com+92e1c6a7dc98707e", user: "7310442", name: "GitHub (octo-work)" },
      ],
      firstMateProvider: () => null,
    };
    const there = (forges: string[]) =>
      signInsLine(
        { ...home, signInsThere: async () => ({ providers: [], forges }) },
        "mini",
        "Mac mini",
      );

    it("offers the account by the host's name and its permanent number, never the home's key", async () => {
      const read = await there(["github.com#583231"]);
      expect(read.missing?.forges).toEqual([
        { host: "github.com", account: "7310442", name: "GitHub (octo-work)" },
      ]);
    });

    it("offers a further GitHub Enterprise account by its server's name and number", async () => {
      const read = await signInsLine(
        {
          providers: () => [],
          forges: () => [
            { host: "ghe.example.com+0a1b2c3d4e5f6a7b", user: "42", name: "GitHub Enterprise" },
          ],
          firstMateProvider: () => null,
          signInsThere: async () => ({ providers: [], forges: [] }),
        },
        "mini",
        "Mac mini",
      );
      expect(read.missing?.forges).toEqual([
        { host: "ghe.example.com", account: "42", name: "GitHub Enterprise" },
      ]);
    });

    it("keeps the warning while the destination holds only the other account, and clears it once it holds both", async () => {
      // The host-only name "github.com" held there by another account never counts for this one.
      expect((await there(["github.com#583231"])).gaps[0]?.text).toBe(
        HOME_MOVE_WORDS.signInAgain("Mac mini", ["GitHub (octo-work)"]),
      );
      expect(await there(["github.com#583231", "github.com#7310442"])).toEqual({
        gaps: [],
      });
    });
  });
});
