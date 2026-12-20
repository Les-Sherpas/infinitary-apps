import { randomUUID } from "node:crypto";
import type { Card } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import type { CallEnd, CallLive, CallMoved, CallStarted } from "@shared/liveVoice";
import { isVoiceCardAct, isVoiceMove, type VoiceCardAct, type VoiceMove } from "@shared/voiceMoves";
import { asTheVoice } from "../askedFromTheCommand";
import {
  CALL_SETUP,
  CARD_ACT_REFUSALS,
  CARD_REPLIED_RESULT,
  cardActRefusedResult,
  cardChangedResult,
  cardPressedResult,
  MOVE_UNANSWERED_RESULT,
  MOVING_CALL_SETUP,
  movedResult,
  moveRefusedResult,
  NOT_A_MOVE_RESULT,
} from "../prompts/liveVoiceCall";
import { CallBridge, type WorkResult } from "./callBridge";
import { type CallTrace, type CallTraces, NO_TRACES } from "./callTrace";
import { cardNoteOf } from "./cardNote";
import { type LiveVoiceModels, NoVoice, type OpenedVoice } from "./liveVoiceModels";
import { heldForVoice, type VoiceCardHost, voiceCardAct } from "./voiceCardActs";
import type { VoiceEvents, VoicePressArgs, VoiceUsage } from "./voiceSession";

/**
 * A call with the first mate (docs/live-voice.md): the live voice model the
 * person picked talks and listens, knows the card in front, and sends
 * anything the app or the crew must do to the first mate's own turn as a
 * message marked spoken, whose reply it speaks as its own. One call at a
 * time; it belongs to the window that started it, and ends when that window
 * goes. Its audio is only ever in memory.
 */

/** The usage purpose a call's voice tokens land under (docs/usage.md). */
export const LIVE_VOICE_CALL_PURPOSE = "live-voice-call";

/** How long a work request waits for the first mate before the voice says it goes on a card. */
export const WORK_WAIT_MS = 3 * 60_000;

/** How long a move waits for its window to say what it came to. */
export const MOVE_WAIT_MS = 5_000;

/** Who started a call: its pushes go to that one window alone. */
export type CallListener = {
  hear(live: CallLive): void;
  onGone(listener: () => void): void;
  /** It runs the voice's moves on its card stack and answers them (`call-voice-moves`). */
  moves?: boolean;
};

/** What a call asks of the first mate. */
export type CallFirstMate = {
  /**
   * One spoken request as a captain message; `onAsk` names its message as it
   * opens. `replaces` names the message it takes the place of, which the
   * first mate takes back only while it is still the newest.
   */
  converse(turn: {
    text: string;
    visibleCardId?: string;
    spoken: true;
    replaces?: string;
    onAsk: (askId: string) => void;
  }): Promise<void>;
  /** The reply to these spoken messages went to the live voice to say: it answers them. */
  spokenOnCall(askIds: readonly string[]): void;
};

export type CallsOptions = {
  voices: Pick<LiveVoiceModels, "open">;
  firstMate: CallFirstMate;
  card(cardId: string): Card | undefined;
  /** Every event the first mate broadcasts; answers the unsubscribe. */
  onEvent(listener: (event: FmEvent) => void): () => void;
  recordUsage(input: {
    taskId: string;
    accountId?: string;
    model: { provider: string; id: string };
    usage: VoiceUsage;
  }): void;
  /**
   * What the voice does on the card in front (`voiceCardActs.ts`): the card
   * as the stage shows it, its draft and its press. Absent, the voice reads
   * only the card's own fields and answers no card.
   */
  cardActs?: VoiceCardHost;
  workWaitMs?: number;
  moveWaitMs?: number;
  /** Where each call writes its start's trace (`callTrace.ts`); none when absent. */
  traces?: CallTraces;
};

type Call = {
  id: string;
  listener: CallListener;
  opened?: OpenedVoice;
  cardId?: string;
  /** The card note the voice was last given, so a revision is told and nothing else twice. */
  note?: string;
  /** Moves sent to the window and not yet answered, each with its wait. */
  moves: Map<string, { move: VoiceMove; timer: NodeJS.Timeout }>;
  bridge: CallBridge;
  trace: CallTrace;
  /**
   * The message the voice's newest request opened, while it has no answer:
   * a request finishing it replaces it.
   */
  lastAsk?: string;
  timers: Map<string, NodeJS.Timeout>;
  ended: boolean;
  unsubscribe: () => void;
};

/**
 * Why a call that opened no session is over. `unavailable` sends the person
 * to Settings, so only a sign-in, key or approval that is not there reads as
 * it; a network, a limit or a provider's fault may pass, and the same call may
 * work again.
 */
function endOf(why: NoVoice["why"]): CallEnd {
  if (typeof why === "string") return why;
  const gone =
    why.outcome === "unreachable" && (why.reason === "sign-in" || why.reason === "no-account");
  return gone ? "unavailable" : "failed";
}

export class Calls {
  private call: Call | undefined;

  constructor(private readonly options: CallsOptions) {}

  /** Whether a call is on; the window's microphone permission reads it. */
  get live(): boolean {
    return this.call !== undefined && !this.call.ended;
  }

  async start(input: { cardId?: string }, listener: CallListener): Promise<CallStarted> {
    if (this.call && !this.call.ended) return { started: false, reason: "busy" };
    const id = randomUUID();
    const call: Call = {
      id,
      listener,
      ...(input.cardId ? { cardId: input.cardId } : {}),
      moves: new Map(),
      bridge: new CallBridge(),
      trace: (this.options.traces ?? NO_TRACES).open(id),
      timers: new Map(),
      ended: false,
      unsubscribe: () => {},
    };
    this.call = call;
    listener.onGone(() => this.end(call.id, "listener-gone"));
    listener.hear({ kind: "state", callId: call.id, state: "connecting" });
    call.unsubscribe = this.options.onEvent((event) => this.heard(call, event));
    try {
      call.opened = await this.options.voices.open(
        listener.moves ? MOVING_CALL_SETUP : CALL_SETUP,
        this.events(call),
      );
    } catch (error) {
      const reason = error instanceof NoVoice ? endOf(error.why) : "failed";
      this.finish(call, reason);
      return { started: false, reason };
    }
    if (call.ended) {
      call.opened.session.close();
      return { started: false, reason: "hung-up" };
    }
    call.trace.voice(call.opened.model);
    this.show(call, call.cardId, true);
    listener.hear({ kind: "state", callId: call.id, state: "live" });
    call.trace.live();
    return { started: true, callId: call.id };
  }

  /** A piece of the captain's speech, 16 kHz 16-bit mono as base64. */
  audio(callId: string, pcm: string): void {
    const call = this.current(callId);
    if (!call?.opened) return;
    const piece = Buffer.from(pcm, "base64");
    call.trace.piece(piece);
    call.opened.session.sendAudio(piece);
  }

  /** The card in front changed, or none is. */
  card(callId: string, cardId: string | undefined): void {
    const call = this.current(callId);
    if (call) this.show(call, cardId);
  }

  /** Some card changed: a revision of the card in front is told to the voice with its version. */
  cardsChanged(): void {
    const call = this.call;
    if (call && !call.ended && call.cardId) this.show(call, call.cardId);
  }

  /**
   * What the window's run of a move came to (`inf:call:moved`): the card in
   * front is told first, then the result, which the voice says.
   */
  moved(callId: string, moveId: string, moved: CallMoved): void {
    const call = this.current(callId);
    const pending = call?.moves.get(moveId);
    if (!call || !pending) return;
    clearTimeout(pending.timer);
    call.moves.delete(moveId);
    if (!moved.ran) {
      call.opened?.session.sendResult(moveId, moveRefusedResult(moved.refusal), true);
      return;
    }
    this.show(call, moved.cardId ?? undefined);
    const title = call.cardId ? this.options.card(call.cardId)?.title : undefined;
    call.opened?.session.sendResult(moveId, movedResult(pending.move, title, moved.from), true);
  }

  /**
   * The first mate's answer said before its turn ends (docs/live-voice.md,
   * "Speaking before the turn ends"), beside the newest message its turn
   * read. It takes the reply line's own path, so it answers the same
   * requests and counts the same way; the line at the turn's end then finds
   * them answered and is not spoken again. Whether any request took it.
   */
  say(askId: string, words: string): boolean {
    const call = this.call;
    if (!call || call.ended || !call.opened) return false;
    const open = call.bridge.open;
    this.heard(call, { type: "firstmate_reply", text: words, askId });
    return call.bridge.open < open;
  }

  end(callId: string, reason: CallEnd = "hung-up"): void {
    const call = this.current(callId);
    if (call) this.finish(call, reason);
  }

  private current(callId: string): Call | undefined {
    const call = this.call;
    return call && !call.ended && call.id === callId ? call : undefined;
  }

  private finish(call: Call, reason: CallEnd): void {
    if (call.ended) return;
    call.ended = true;
    call.unsubscribe();
    for (const timer of call.timers.values()) clearTimeout(timer);
    call.timers.clear();
    for (const { timer } of call.moves.values()) clearTimeout(timer);
    call.moves.clear();
    call.opened?.session.close();
    void call.trace.end(reason);
    call.listener.hear({
      kind: "state",
      callId: call.id,
      state: "ended",
      ended: reason,
    });
  }

  /** Gives the voice the card in front when it or its version changed, or always at the start. */
  private show(call: Call, cardId: string | undefined, always = false): void {
    const acts = this.options.cardActs;
    const card = cardId ? (acts?.card(cardId) ?? this.options.card(cardId)) : undefined;
    const note = card
      ? acts
        ? cardNoteOf(card, acts.draft(card.id), (actionId) => {
            const action = card.actions.find((one) => one.id === actionId);
            return Boolean(action && heldForVoice(action, acts.holds(card)));
          })
        : cardNoteOf(card)
      : undefined;
    if (!always && call.cardId === cardId && call.note === note?.text) return;
    if (cardId) call.cardId = cardId;
    else delete call.cardId;
    if (note) {
      call.note = note.text;
      call.trace.card({ chars: note.chars, sent: note.text.length });
    } else delete call.note;
    call.opened?.session.setCard(note?.text);
  }

  private events(call: Call): VoiceEvents {
    return {
      audio: (pcm) => {
        if (!call.ended)
          call.listener.hear({
            kind: "audio",
            callId: call.id,
            pcm: pcm.toString("base64"),
          });
      },
      cut: () => {
        if (!call.ended) call.listener.hear({ kind: "cut", callId: call.id });
      },
      heard: (text) => {
        call.trace.words("heard", text);
        if (!call.ended)
          call.listener.hear({
            kind: "words",
            callId: call.id,
            who: "captain",
            text,
          });
      },
      said: (text) => {
        call.trace.words("said", text);
        if (!call.ended)
          call.listener.hear({
            kind: "words",
            callId: call.id,
            who: "first-mate",
            text,
          });
      },
      work: (request) => this.work(call, request),
      press: (press) => this.press(call, press),
      usage: (usage) => {
        if (!call.opened) return;
        this.options.recordUsage({
          taskId: LIVE_VOICE_CALL_PURPOSE,
          ...(call.opened.accountId ? { accountId: call.opened.accountId } : {}),
          model: call.opened.model,
          usage,
        });
      },
      closed: (how) => this.finish(call, how === "failed" ? "failed" : "provider-closed"),
      provider: (event) => call.trace.provider(event),
      scored: (score) => call.trace.score(score),
      reopened: (why, fromAudioMs) => call.trace.session(why, fromAudioMs),
    };
  }

  /**
   * The voice asked for work: one message to the first mate, marked spoken,
   * with the card in front. A request that finishes the voice's last one,
   * before that one's answer, replaces its message, so the first mate acts on
   * the whole request once (docs/live-voice.md, "The bridge").
   */
  private work(call: Call, request: { id: string; request: string; finishesLast?: true }): void {
    if (call.ended || call.bridge.has(request.id)) return;
    const text = request.request.trim();
    const replaces = request.finishesLast ? call.lastAsk : undefined;
    let askId: string | undefined;
    if (text) {
      void this.options.firstMate
        .converse({
          text,
          ...(call.cardId ? { visibleCardId: call.cardId } : {}),
          spoken: true,
          ...(replaces ? { replaces } : {}),
          onAsk: (id) => {
            askId = id;
          },
        })
        .catch(() => this.send(call, call.bridge.unsent(request.id)));
    }
    if (askId) call.lastAsk = askId;
    else delete call.lastAsk;
    call.bridge.requested(request.id, askId);
    if (!askId) {
      // Nothing reached the first mate, so nothing will answer it.
      this.send(call, call.bridge.unsent(request.id));
      return;
    }
    call.timers.set(
      request.id,
      setTimeout(
        () => this.send(call, call.bridge.slow(request.id)),
        this.options.workWaitMs ?? WORK_WAIT_MS,
      ),
    );
    this.working(call);
  }

  /**
   * The voice pressed a move: the window holding the call runs it, with no
   * first mate turn. Anything that is not a move on the card stack, or a
   * window that runs none, moves nothing and the voice hears so.
   */
  private press(call: Call, press: { id: string; move: string } & VoicePressArgs): void {
    if (call.ended || call.moves.has(press.id)) return;
    // A press opens no message, so the voice's newest request has none a
    // flagged request could finish: words after "Show me the next" pressed
    // as a move would otherwise take back an earlier, unanswered request.
    delete call.lastAsk;
    const session = call.opened?.session;
    if (call.listener.moves && isVoiceCardAct(press.move)) {
      this.answer(call, press.id, press.move, press);
      return;
    }
    if (!call.listener.moves || !isVoiceMove(press.move)) {
      session?.sendResult(press.id, NOT_A_MOVE_RESULT, true);
      return;
    }
    const move = press.move;
    call.moves.set(press.id, {
      move,
      timer: setTimeout(() => {
        if (!call.moves.delete(press.id) || call.ended) return;
        call.opened?.session.sendResult(press.id, MOVE_UNANSWERED_RESULT, true);
      }, this.options.moveWaitMs ?? MOVE_WAIT_MS),
    });
    call.listener.hear({
      kind: "move",
      callId: call.id,
      moveId: press.id,
      move,
      ...(move === "cards.go-to" && press.card ? { card: press.card.slice(0, 200) } : {}),
    });
  }

  /**
   * The voice answered the card in front (docs/live-voice.md, "Answering the
   * card in front"): run at once on the home, marked as the voice's, with no
   * first mate turn. The card note goes again with what changed before the
   * voice hears the result.
   */
  private answer(call: Call, id: string, act: VoiceCardAct, args: VoicePressArgs): void {
    const session = call.opened?.session;
    const acts = this.options.cardActs;
    if (!acts) {
      session?.sendResult(id, cardActRefusedResult(CARD_ACT_REFUSALS.noAnswering), true);
      return;
    }
    const result = asTheVoice(() => voiceCardAct(acts, call.cardId, act, args));
    if (call.ended) return;
    this.show(call, call.cardId);
    const words =
      "refused" in result
        ? cardActRefusedResult(result.refused)
        : "changed" in result
          ? cardChangedResult(result.changed)
          : "pressed" in result
            ? cardPressedResult(result.pressed)
            : CARD_REPLIED_RESULT;
    call.opened?.session.sendResult(id, words, true);
  }

  private heard(call: Call, event: FmEvent): void {
    if (call.ended) return;
    if (event.type === "user_turn" && event.askId) call.bridge.opened(event.askId);
    else if (event.type === "firstmate_reply" && event.askId && !event.withdrawn) {
      // An answered request is no longer under way, so nothing said after its
      // answer finishes it: real voices flagged a new request as finishing an
      // answered one, which would take that one back and undo what it did.
      if (event.askId === call.lastAsk) delete call.lastAsk;
      const answered = this.send(call, call.bridge.replied(event.askId, event.words ?? event.text));
      if (answered.length > 0) this.options.firstMate.spokenOnCall(answered);
    } else if (event.type === "turn_failed" && event.taskId === "firstmate")
      this.send(call, call.bridge.failed());
  }

  /** Hands results to the live session; answers the messages of those it took. */
  private send(call: Call, results: WorkResult[]): string[] {
    const session = call.opened?.session;
    if (call.ended || results.length === 0) return [];
    const taken: string[] = [];
    for (const result of results) {
      clearTimeout(call.timers.get(result.id));
      call.timers.delete(result.id);
      if (!session) continue;
      session.sendResult(result.id, result.result, result.speak);
      if (result.askId) taken.push(result.askId);
    }
    this.working(call);
    return taken;
  }

  private working(call: Call): void {
    call.listener.hear({
      kind: "working",
      callId: call.id,
      open: call.bridge.open,
    });
  }
}
