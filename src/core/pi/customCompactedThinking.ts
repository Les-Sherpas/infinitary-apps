import { isDeepStrictEqual } from "node:util";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { AgentSession, SessionManager } from "@earendil-works/pi-coding-agent";

type Messages = AgentSession["messages"];
type Content = Extract<Messages[number], { role: "assistant" }>["content"];

/**
 * The context a custom Anthropic Messages connection sends after compaction:
 * the assistant turns Pi kept from before its summary lose their thinking
 * blocks, signed and redacted alike, and keep every other block (outside
 * issue #1393).
 *
 * Claude binds a thinking block's signature to everything before it. Pi's
 * summary replaced that conversation, so the API refuses each kept block as
 * "bound to a different conversation", and every retry sends the same blocks.
 * Pi's own guard, `block_binding: drop_block`, needs an `anthropic-beta`
 * header the connection never forwards. Removing the kept turns' thinking is
 * Anthropic's other remedy when the client writes the summary, and needs no
 * beta. Thinking produced after the summary is bound to the conversation as
 * sent here, so it stays.
 *
 * The record's order decides which turns follow the summary, never the
 * stamps: Pi stamps the summary and each turn in whole milliseconds, and the
 * first turn after a summary often starts in the summary's own millisecond.
 * A turn counts as following only when it matches, block for block, an
 * assistant message the record holds after its latest compaction entry, so a
 * turn the record cannot place loses its thinking, the remedy Claude's
 * refusal names. The match is by value: Pi's extension runner hands the
 * context over as a structured clone.
 *
 * Budget thinking (Pi's `enabled` type, models without adaptive thinking) is
 * left alone: it requires the final assistant turn of a tool loop to start
 * with its thinking, which a compaction in the middle of a run keeps, and
 * those models' blocks carry no such binding.
 */
export function withoutCompactedThinking(
  messages: Messages,
  model: Model<Api> | undefined,
  thinkingLevel: string | undefined,
  record: Pick<SessionManager, "getBranch">,
): Messages {
  if (model?.api !== "anthropic-messages" || budgetThinking(model, thinkingLevel)) return messages;
  if (!messages.some((message) => message.role === "compactionSummary")) return messages;
  const following = turnsAfterSummary(record);
  return messages.map((message) =>
    message.role === "assistant" &&
    message.content.some((block) => block.type === "thinking") &&
    !following
      .get(message.timestamp)
      ?.some((content) => isDeepStrictEqual(content, message.content))
      ? { ...message, content: message.content.filter((block) => block.type !== "thinking") }
      : message,
  );
}

/** The content of each assistant message the record holds after its latest compaction, by stamp. */
function turnsAfterSummary(record: Pick<SessionManager, "getBranch">) {
  const branch = record.getBranch();
  const compaction = branch.findLastIndex((entry) => entry.type === "compaction");
  const following = new Map<number, Content[]>();
  if (compaction < 0) return following;
  for (const entry of branch.slice(compaction + 1)) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const { timestamp, content } = entry.message;
    following.set(timestamp, [...(following.get(timestamp) ?? []), content]);
  }
  return following;
}

/** Pi's Messages writer sends `thinking: {type: "enabled", budget_tokens}` exactly then. */
function budgetThinking(model: Model<Api>, thinkingLevel: string | undefined): boolean {
  const compat = model.compat as { forceAdaptiveThinking?: boolean } | undefined;
  return (
    model.reasoning === true &&
    thinkingLevel !== undefined &&
    thinkingLevel !== "off" &&
    compat?.forceAdaptiveThinking !== true
  );
}
