import type { CardAction } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";
import { type ReviewModels, SWITCH_MISS_MESSAGES } from "@shared/reviewModels";
import type React from "react";
import { useCallback, useRef, useState } from "react";
import { useCommandKeys } from "../app/keyHints";
import type { StoredReviewModelPick } from "../app/reviewModelPicks";
import { useShellStore } from "../app/store";
import { type CascadeItem, MenuCascade } from "../design/core/MenuCascade";
import type { RowMenuItem } from "../design/core/MenuPanel";
import { useRestLabelWith } from "../design/core/restLabel";
import { SlotBars, slotWords } from "../design/quota/SlotBadge";

/** Where the model's or level's name sits in the button's words, whatever the language's order. */
const NAME_MARK = "\u0000";

/** The chevron segment's width, and how far short of the pill's top and bottom the hairline stops. */
const CHEVRON_WIDTH = 30;
const HAIRLINE_INSET = 8;

/** The attribute `cards.review-model` finds the shown card's chevron by. */
export const REVIEW_MODEL_CHEVRON = "data-review-model-menu";

/** The words of a picked button: "Critique with GPT-6.2 Sol", the name lit. */
function pickedWords(label: string, pick: StoredReviewModelPick): React.ReactNode {
  const name = "level" in pick.pick ? slotWords(pick.pick.level) : (pick.name ?? pick.pick.model);
  const text =
    "level" in pick.pick
      ? m.cardReviewModelAt({ button: label, level: NAME_MARK })
      : m.cardReviewModelWith({ button: label, model: NAME_MARK });
  const [before = "", after = ""] = text.split(NAME_MARK);
  return (
    <span data-review-model-words="">
      {before}
      <span data-review-model-name="" style={{ color: "var(--accent)" }}>
        {name}
      </span>
      {after}
    </span>
  );
}

/** The name a pick reads by in the chevron's label. */
function pickName(pick: StoredReviewModelPick): string {
  return "level" in pick.pick ? slotWords(pick.pick.level) : (pick.name ?? pick.pick.model);
}

/**
 * The menu's items: Auto first, checked while nothing is picked, then one
 * row per Difficulty level, each opening that level's Auto, which names the
 * app's pick there now, and every model placed there with its provider or
 * whose model it is, a dim one saying why it cannot take the run.
 */
export function reviewModelItems(
  read: ReviewModels | null,
  actionId: string,
  pick: StoredReviewModelPick | undefined,
  choose: (next: StoredReviewModelPick | null) => void,
): CascadeItem[] {
  const auto: CascadeItem = {
    id: "auto",
    label: m.recordModelMenuAuto(),
    detail: m.cardReviewModelAutoDetail(),
    chosen: pick === undefined,
    ...(pick === undefined ? {} : { onSelect: () => choose(null) }),
  };
  if (read === null)
    return [
      auto,
      { separator: true },
      { id: "reading", label: m.recordModelMenuReading(), disabled: true },
    ];
  if (!read.ok)
    return [
      auto,
      { separator: true },
      { id: "unread", label: m.recordModelMenuUnread(), detail: read.text, disabled: true },
    ];
  const pickedLevel: Slot | undefined = pick
    ? "level" in pick.pick
      ? pick.pick.level
      : pick.level
    : undefined;
  const named = pick && "model" in pick.pick ? pick.pick.model : undefined;
  return [
    auto,
    { separator: true },
    ...read.levels.map((each): CascadeItem => {
      const here = pickedLevel === each.level;
      const models: RowMenuItem[] = each.models.map((model) => {
        const chosen = here && named === model.key;
        const tag =
          model.tag === "planned"
            ? m.cardReviewModelPlanned()
            : model.tag === "built"
              ? m.cardReviewModelBuilt()
              : undefined;
        return {
          id: `model:${each.level}:${model.key}`,
          label: model.name,
          chosen,
          trailing: (
            <span
              data-menu-model-tag={model.tag ?? "provider"}
              style={{
                fontSize: "var(--text-xs)",
                color: tag ? "var(--accent)" : "var(--fg-3)",
              }}
            >
              {tag ?? model.provider}
            </span>
          ),
          ...(model.miss ? { disabled: true, detail: m[SWITCH_MISS_MESSAGES[model.miss]]() } : {}),
          ...(chosen
            ? {}
            : {
                onSelect: () =>
                  choose({
                    actionId,
                    pick: { model: model.key },
                    name: model.name,
                    level: each.level,
                  }),
              }),
        };
      });
      const levelChosen = here && named === undefined;
      return {
        id: `level:${each.level}`,
        label: slotWords(each.level),
        leading: <SlotBars slot={each.level} />,
        chosen: here,
        submenu: {
          label: m.recordModelMenuLevel({ level: slotWords(each.level) }),
          items: [
            {
              id: `auto:${each.level}`,
              label: m.recordModelMenuAuto(),
              chosen: levelChosen,
              ...(each.auto
                ? {
                    detail: each.auto.direction
                      ? m.cardReviewModelAutoDirection({ model: each.auto.name })
                      : m.recordModelMenuAutoPick({ model: each.auto.name }),
                  }
                : { disabled: true, detail: m.cardReviewModelNone() }),
              ...(levelChosen
                ? {}
                : { onSelect: () => choose({ actionId, pick: { level: each.level } }) }),
            },
            ...(models.length > 0 ? [{ separator: true as const }, ...models] : []),
          ],
        },
      };
    }),
  ];
}

/**
 * A review button with its model menu (design skill Button, "A split
 * button"; docs/delivery-rigor.md, "Choosing the model that reviews"):
 * Critique on a ready plan card or Review carefully on a merge card, drawn
 * as one pill whose border wraps the words and a chevron segment, parted by
 * a hairline. The words half is the card's own footer button and presses as
 * it always has; the chevron is its own Tab stop that opens the menu, which
 * ↓ on it and `cards.review-model` open too, and Delete or Backspace on it
 * clears a pick. A pick only sets the model the press will use.
 */
export function ReviewModelSplit({
  cardId,
  action,
  label,
  variant,
  busy,
  children,
}: {
  cardId: string;
  action: CardAction;
  /** The button's own words, which the menu's labels name. */
  label: string;
  variant: NonNullable<CardAction["variant"]>;
  /** The card's press is in flight: the chevron waits with the button. */
  busy: boolean;
  /** The card's footer button, given the words and the style that make it the pill's first half. */
  children: (half: { words: React.ReactNode; style: React.CSSProperties }) => React.ReactNode;
}) {
  const stored = useShellStore((s) => s.reviewModelPicks[cardId]);
  const pick = stored?.actionId === action.id ? stored : undefined;
  const setPick = useShellStore((s) => s.setReviewModelPick);
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<ReviewModels | null>(null);
  const [lit, setLit] = useState<"words" | "chevron" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const asked = useRef(0);
  const { keys, "aria-keyshortcuts": shortcuts } = useCommandKeys("cards.review-model");

  const show = useCallback(() => {
    setOpen(true);
    setRead(null);
    const ask = ++asked.current;
    const reviewModels = window.infinitary.cards.reviewModels;
    if (!reviewModels) return;
    reviewModels(cardId, action.id)
      .then((answer) => {
        if (asked.current === ask) setRead(answer);
      })
      .catch((caught: unknown) => {
        if (asked.current === ask)
          setRead({ ok: false, text: caught instanceof Error ? caught.message : String(caught) });
      });
  }, [cardId, action.id]);

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  const choose = (next: StoredReviewModelPick | null) => setPick(cardId, next);

  const chevronLabel = pick
    ? m.cardReviewModelChevronPicked({ button: label, model: pickName(pick) })
    : m.cardReviewModelChevron({ button: label });
  const rest = useRestLabelWith<HTMLButtonElement>(
    chevronLabel,
    { keys },
    {
      ref: trigger,
      onPointerEnter: () => setLit("chevron"),
      onPointerLeave: () => setLit(null),
      onKeyDown: (event) => {
        if (event.key === "ArrowDown" && !open) {
          event.preventDefault();
          show();
        } else if ((event.key === "Delete" || event.key === "Backspace") && pick) {
          event.preventDefault();
          choose(null);
        }
      },
    },
  );

  const primary = variant === "primary";
  const border = variant === "danger" ? "var(--danger)" : primary ? "transparent" : "var(--line-2)";
  const litBackground = primary
    ? "var(--accent-hover)"
    : variant === "danger"
      ? "var(--danger-dim)"
      : "var(--bg-3)";
  const radius = "calc(var(--radius-m) - 1px)";
  return (
    <span
      data-review-model-split=""
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        position: "relative",
        maxWidth: "100%",
        minWidth: 0,
        flexShrink: 0,
        border: `1px solid ${border}`,
        borderRadius: "var(--radius-m)",
        background: primary ? "var(--accent)" : "transparent",
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only tracks the pointer to light its half */}
      <span
        style={{ display: "inline-flex", minWidth: 0 }}
        onPointerEnter={() => setLit("words")}
        onPointerLeave={() => setLit(null)}
      >
        {children({
          words: pick ? pickedWords(label, pick) : label,
          style: {
            border: 0,
            borderStartStartRadius: radius,
            borderEndStartRadius: radius,
            borderStartEndRadius: 0,
            borderEndEndRadius: 0,
            // Whole words: a long model name moves the button down a row, never splits a word.
            whiteSpace: "normal",
            overflowWrap: "normal",
          },
        })}
      </span>
      <span
        aria-hidden="true"
        data-review-model-hairline=""
        style={{
          alignSelf: "stretch",
          width: 1,
          margin: `${HAIRLINE_INSET}px 0`,
          background: "var(--line-2)",
          visibility: lit ? "hidden" : "visible",
        }}
      />
      <button
        {...rest}
        type="button"
        {...{ [REVIEW_MODEL_CHEVRON]: "" }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={chevronLabel}
        aria-keyshortcuts={shortcuts}
        disabled={busy}
        onClick={() => (open ? close() : show())}
        style={{
          width: CHEVRON_WIDTH,
          flexShrink: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          border: 0,
          padding: 0,
          cursor: busy ? "default" : "pointer",
          color: primary ? "var(--on-accent)" : "var(--fg-2)",
          background: lit === "chevron" && !busy ? litBackground : "transparent",
          borderStartEndRadius: radius,
          borderEndEndRadius: radius,
          opacity: busy ? 0.4 : 1,
          transition: "background var(--dur-fast) var(--ease-out)",
        }}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <MenuCascade
        open={open}
        label={m.cardReviewModelHead({ button: label })}
        items={reviewModelItems(read, action.id, pick, choose)}
        trigger={trigger}
        onClose={close}
      />
    </span>
  );
}
