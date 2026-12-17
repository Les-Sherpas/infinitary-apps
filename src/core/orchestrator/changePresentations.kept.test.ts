import type {
  ChangePresentationRecord,
  PresentationCompletion,
  PresentationPublication,
} from "@shared/changePresentation";
import { describe, expect, it } from "vitest";
import { arrange, BRANCH, HEAD, TASK } from "../../../tests/helpers/changePresentationsHarness";
import { ForgeWriteError, presentationContentHash } from "../forge";
import { stageChangePresentation } from "../pi/changePresentation";
import { keptRevisions } from "./storyRevisions";

// INF-14959: a batched change later opened as a pull request of its own keeps its
// confirmation on the pushed branch beside the publication, as INF-14726's did
// (docs/forge.md, "Saved change stories": the last complete revision remains).
describe("a story confirmed on its pushed branch, then published on a pull request of its own", () => {
  it("resumes a republication at a pushed version that stopped partway", async () => {
    const at = await arrange();
    await at.prepare();
    await at.service.confirmBranch(TASK, 1, at.forge, BRANCH, at.draft.title);
    const own = await stageChangePresentation(
      { ...at.draft, why: ["The pull request of the change's own tells its story."] },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    expect(await at.service.prepare(TASK, own, at.forge)).toBe(2);
    const change = await at.publish(2);
    const pushed = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    at.change = { ...change, headSha: pushed };
    at.setHead(pushed);
    // The words GitHub's description write answers when it sends nothing.
    at.update.mockRejectedValueOnce(
      new ForgeWriteError(
        "failed",
        "transient",
        "Could not reread the pull request; no description was sent.",
      ),
    );
    await expect(at.service.republishMoved(TASK, at.change, at.forge)).rejects.toThrow(
      "no description was sent",
    );

    await at.service.republishMoved(TASK, at.change, at.forge);

    expect(at.tasks.delivery.changePresentation(TASK)?.published).toMatchObject({
      revision: 3,
      head: pushed,
      refreshOf: 2,
      state: "confirmed",
    });
  });
});

// Bounded check of the rule docs/forge.md, "Saved change stories", states: saving keeps
// the newest revision, the last complete one and the one a merge approval's card showed,
// and no other. The last complete one is the published revision where the story has a
// publication, the opening one while no publication is confirmed, and otherwise the one
// confirmed on the pushed branch or kept locally.
describe("the revisions a saved story keeps", () => {
  it("keeps every ledger's newest, last complete and clicked revisions and no other, up to four revisions", async () => {
    const at = await arrange();
    await at.prepare();
    const story = at.tasks.delivery.changePresentation(TASK)?.revisions[0];
    if (!story) throw new Error("The harness saved a story.");
    const completion = (revision: number): PresentationCompletion => ({
      revision,
      head: HEAD,
      contentHash: presentationContentHash(story),
    });
    const publication = (
      revision: number,
      state: PresentationPublication["state"],
    ): PresentationPublication => ({
      revision,
      head: HEAD,
      state,
      region: "<!-- story -->",
      regionHash: "0".repeat(64),
      number: 1,
    });
    let cases = 0;
    for (let count = 1; count <= 4; count += 1) {
      const named = [undefined, ...Array.from({ length: count }, (_, index) => index + 1)];
      for (const confirmed of named)
        for (const published of named)
          for (const sent of named)
            for (const clicked of named) {
              const record: ChangePresentationRecord = {
                revisions: Array.from({ length: count }, (_, index) => ({
                  ...story,
                  revision: index + 1,
                })),
                receipts: [],
                ...(confirmed ? { completion: completion(confirmed) } : {}),
                ...(published ? { published: publication(published, "confirmed") } : {}),
                // A publication beside the published one is that one, or a replacement whose write is unresolved.
                ...(sent
                  ? {
                      publication: publication(
                        sent,
                        sent === published ? "confirmed" : "uncertain",
                      ),
                    }
                  : {}),
              };
              const complete =
                published !== undefined ? published : sent !== undefined ? sent : confirmed;
              const kept = keptRevisions(record, clicked).map((saved) => saved.revision);
              const label = JSON.stringify({ count, confirmed, published, sent, clicked });
              // Readers take the newest revision as the ledger's last.
              expect(kept.at(-1), label).toBe(count);
              if (clicked !== undefined) expect(kept, label).toContain(clicked);
              if (complete !== undefined) expect(kept, label).toContain(complete);
              for (const revision of kept)
                expect([count, clicked, complete], label).toContain(revision);
              cases += 1;
            }
    }
    expect(cases).toBe(2 ** 4 + 3 ** 4 + 4 ** 4 + 5 ** 4);
  });
});
