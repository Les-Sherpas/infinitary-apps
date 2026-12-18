import {
  VOTE_OPTIONS_MAX,
  VOTE_QUESTIONS_MAX,
  VOTE_WORD_MAX,
} from "@shared/plugins/frameVoteScript";
import type { ShareKeys } from "@shared/share/sealing";
import { type SharedCard, type VoteSubject, voteDigests } from "@shared/share/sharedCard";
import { parseDocument } from "htmlparser2";

/**
 * The questions and buttons a shared card's page offers votes on, read from the copy the app sent, and the digests
 * each option votes under (docs/card-links.md, "Votes"). The page's vote script finds questions in the frame
 * (`FRAME_VOTE_SCRIPT`'s `find`); this reads the same markup the same way, so the app can tell which option each
 * digest the service counts is.
 */

type Node = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  parent?: Node | null;
};

export type VoteQuestion = {
  name: string;
  many: boolean;
  options: { value: string; label: string }[];
};

/** One digest pair the page votes under, with what it means on the card. */
export type Ballot = {
  q: string;
  o: string;
  kind: VoteSubject["kind"];
  /** The question's name, or the button's id. */
  name: string;
  /** The option's value; empty for a button. */
  value: string;
  label: string;
};

function textOf(node: Node): string {
  if (node.type === "text") return node.data ?? "";
  if (node.type === "comment" || node.name === "script" || node.name === "style") return "";
  return (node.children ?? []).map(textOf).join("");
}

function squeezed(node: Node): string {
  return textOf(node).replace(/\s+/g, " ").trim().slice(0, VOTE_WORD_MAX);
}

function rowOf(node: Node): Node {
  for (let at = node.parent; at; at = at.parent) if (at.name === "label") return at;
  return node.parent ?? node;
}

function walk(nodes: readonly Node[], visit: (node: Node) => void): void {
  for (const node of nodes) {
    visit(node);
    if (node.name !== "template") walk(node.children ?? [], visit);
  }
}

/** The card's questions in document order: radio and checkbox groups first, then selects, as the script finds them. */
export function voteQuestionsIn(html: string): VoteQuestion[] {
  const document = parseDocument(html) as unknown as Node;
  const groups = new Map<string, VoteQuestion>();
  const order: VoteQuestion[] = [];
  const selects: Node[] = [];
  walk(document.children ?? [], (node) => {
    if (node.type !== "tag") return;
    if (node.name === "select" && node.attribs?.name) selects.push(node);
    if (node.name !== "input") return;
    const type = (node.attribs?.type ?? "").toLowerCase();
    const name = node.attribs?.name ?? "";
    if ((type !== "radio" && type !== "checkbox") || !name) return;
    const value = node.attribs?.value || "on";
    if (name.length > VOTE_WORD_MAX || value.length > VOTE_WORD_MAX) return;
    let group = groups.get(name);
    if (!group) {
      if (order.length >= VOTE_QUESTIONS_MAX) return;
      group = { name, many: type === "checkbox", options: [] };
      groups.set(name, group);
      order.push(group);
    }
    if (group.options.length >= VOTE_OPTIONS_MAX) return;
    group.options.push({ value, label: squeezed(rowOf(node)) });
  });
  for (const select of selects) {
    const name = select.attribs?.name ?? "";
    if (name.length > VOTE_WORD_MAX || groups.has(name) || order.length >= VOTE_QUESTIONS_MAX)
      continue;
    const group: VoteQuestion = { name, many: "multiple" in (select.attribs ?? {}), options: [] };
    groups.set(name, group);
    order.push(group);
    walk(select.children ?? [], (node) => {
      if (node.type !== "tag" || node.name !== "option") return;
      // An option with no value attribute votes under its text, as the browser's `option.value` gives it: ASCII
      // whitespace collapsed and trimmed.
      const value =
        node.attribs?.value ??
        textOf(node)
          .replace(/[\t\n\f\r ]+/g, " ")
          .replace(/^ | $/g, "");
      if (!value || value.length > VOTE_WORD_MAX || group.options.length >= VOTE_OPTIONS_MAX)
        return;
      group.options.push({ value, label: squeezed(node) });
    });
  }
  return order;
}

/** Every digest pair a copy's page votes under: each option of each question, then each button. */
export async function ballotsOf(
  keys: Pick<ShareKeys, "vote">,
  shared: Pick<SharedCard, "html" | "buttons">,
): Promise<Ballot[]> {
  const ballots: Ballot[] = [];
  let digested = 0;
  for (const question of voteQuestionsIn(shared.html)) {
    for (const option of question.options) {
      // As the page's `voteBook`: each tick of a question that takes several answers counts toward the bound.
      if (digested >= VOTE_QUESTIONS_MAX) break;
      const subject: VoteSubject = {
        kind: question.many ? "tick" : "one",
        name: question.name,
        value: option.value,
      };
      ballots.push({
        ...(await voteDigests(keys, subject)),
        kind: subject.kind,
        name: question.name,
        value: option.value,
        label: option.label || option.value,
      });
      if (question.many) digested += 1;
    }
    if (!question.many) digested += 1;
  }
  for (const button of shared.buttons) {
    const subject: VoteSubject = { kind: "button", id: button.id };
    ballots.push({
      ...(await voteDigests(keys, subject)),
      kind: "button",
      name: button.id,
      value: "",
      label: button.label,
    });
  }
  return ballots;
}
