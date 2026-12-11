import type { Scenario } from "../mockProvider";
import { githubChange } from "./githubChange";

/** A draft opened on the task's pushed branch after its story was saved but before publication. */
export function publishOverDraft(openDraft: () => void): Scenario {
  return () => {
    const change = githubChange();
    let opened = false;
    return (request) => {
      const answer = change(request);
      if (
        !opened &&
        answer &&
        "calls" in answer &&
        answer.calls.some((c) => c.name === "open_change")
      ) {
        openDraft();
        opened = true;
      }
      return answer;
    };
  };
}
