import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { typeAhead } from "../../src/renderer/src/frameRealm/panelProps";
import { holdTypedAhead, takeTypedAhead } from "../../src/renderer/src/plugins/typedAhead";

/**
 * Find a task pressed as the first key after the Tasks panel's page was let
 * go, with its words typed at once (this change's live proof: only the
 * last letter reached the search). The window holds the letters typed
 * while the page is born and the page types them into the field its ask
 * focuses (docs/ui-plugins.md, "A panel let go").
 */

test("the window holds plain letters for a page being born, and Backspace takes one back", async () => {
  const prompt = document.createElement("textarea");
  document.body.append(prompt);
  prompt.focus();
  holdTypedAhead("now");
  await userEvent.keyboard("probe 4x{Backspace}");
  expect(prompt.value).toBe("");
  expect(takeTypedAhead("now")).toBe("probe 4");
  await userEvent.keyboard("y");
  expect(prompt.value).toBe("y");
  prompt.remove();
});

test("another key ends the hold and goes where it would have gone", async () => {
  const prompt = document.createElement("textarea");
  document.body.append(prompt);
  prompt.focus();
  holdTypedAhead("now");
  await userEvent.keyboard("ab{Enter}c");
  expect(prompt.value).toBe("\nc");
  expect(takeTypedAhead("now")).toBe("ab");
  prompt.remove();
});

test("the page types held letters into the field its ask focuses after it renders", async () => {
  const search = document.createElement("input");
  search.type = "search";
  const heard: string[] = [];
  search.addEventListener("input", () => heard.push(search.value));
  document.body.append(search);
  typeAhead("probe 4");
  expect(search.value).toBe("");
  search.focus();
  expect(search.value).toBe("probe 4");
  expect(heard).toEqual(["probe 4"]);
  await userEvent.keyboard("2");
  expect(search.value).toBe("probe 42");
  search.remove();
});
