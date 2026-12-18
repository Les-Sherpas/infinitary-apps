import type { CardLinkInput } from "@shared/cardLinkInput";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { FrameVoteQuestionState, FrameVoteState } from "@shared/plugins/frameVoteScript";

/**
 * The state the author's vote drawing draws in a shared card's frame: each question's counts by option value, always
 * shown to the author, nothing picked, and a line in the app's own words. Numbers and the app's words only: no name and
 * no note goes into a frame whose card may run a script of its own (docs/card-links.md, "What came in from the link").
 */
export function authorVoteState(input: Pick<CardLinkInput, "questions">): FrameVoteState {
  const questions: Record<string, FrameVoteQuestionState> = {};
  for (const question of input.questions) {
    const counts: Record<string, number> = {};
    const countWords: Record<string, string> = {};
    let total = 0;
    for (const option of question.options) {
      counts[option.value] = option.count;
      countWords[option.value] = formatNumber(option.count);
      total += option.count;
    }
    questions[question.name] = {
      shown: total > 0,
      counts,
      countWords,
      mine: [],
      line: total > 0 ? m.cardLinkVotesFromLink({ count: total }) : m.shareVotesNone(),
      acts: [],
    };
  }
  return { infVotes: 1, type: "state", readOnly: true, closed: false, questions };
}
