import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { StatusDot } from "../design/core/StatusDot";
import { askTabFocus } from "./taskTabs";
import { useTurnDoing } from "./useReplyDoing";
import "./cardThread.css";

const chevron = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
);

/**
 * The working row on a card its crewmate answers before anyone wrote under
 * it (docs/card-threads.md, "Working before a thread"; the design skill's
 * components/cards/CardThread.prompt.md): with no thread there is no
 * thread's working row, so while the crewmate's turn runs this row sits
 * where a folded thread's latest line would - the list's still ember dot,
 * `working`, and what the crewmate does in this turn. It opens the task's
 * Crewmate tab in front of the card, which Hide returns to.
 *
 * It never gives back height it reached while the same card version shows
 * at the same width, as the thread's status line does (INF-7551): the
 * stage keeps the card centred, so a row coming and going each turn would
 * move both of the card's edges. A new version, a new width or a window
 * resize starts the hold again. With nothing held and no turn running it
 * draws nothing, so the field keeps its place under the hairline.
 */
export function WorkingBeforeThread({
  card,
  working,
}: {
  card: Pick<Card, "id" | "taskId" | "offerId">;
  working: boolean;
}) {
  const version = card.offerId ?? card.id;
  const doing = useTurnDoing(working ? card.taskId : undefined);
  const [held, setHeld] = useState(0);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const width = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is the trigger.
  useLayoutEffect(() => setHeld(0), [version]);
  // The row's layout height, never a drawn box an entrance moves.
  useLayoutEffect(() => {
    const row = box?.firstElementChild;
    const tall = row instanceof HTMLElement ? row.offsetHeight : 0;
    setHeld((was) => Math.max(was, tall));
  });
  useEffect(() => {
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      const now = entry?.contentRect.width ?? 0;
      if (width.current > 0 && Math.abs(now - width.current) > 0.5) setHeld(0);
      width.current = now;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  useEffect(() => {
    const resized = () => setHeld(0);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  const taskId = card.taskId;
  if ((!working || !taskId) && held === 0) return null;
  const open = (event: MouseEvent) => {
    if (!taskId) return;
    // A key's press hands the focus to the Crewmate tab's strip, as a tab
    // key does (`goToTab`).
    if (event.detail === 0) askTabFocus();
    useShellStore.getState().openCrewmateView(taskId, { cardId: card.id });
  };
  return (
    <div
      ref={setBox}
      data-working-before-thread=""
      style={{ minHeight: held > 0 ? held : undefined, minWidth: 0 }}
    >
      {working && taskId && (
        <button
          type="button"
          data-working-cue={card.id}
          aria-label={m.cardWorkingCueLabel()}
          onClick={open}
        >
          <span data-working-cue-dot="" aria-hidden="true">
            <StatusDot tone="busy" label="" nativeTitle={false} />
          </span>
          <span data-working-cue-state="">{m.cardThreadWorking()}</span>
          <span data-working-cue-doing="">{doing ?? ""}</span>
          {chevron}
        </button>
      )}
    </div>
  );
}
