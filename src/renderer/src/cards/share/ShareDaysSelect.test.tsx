import {
  CARD_LINK_ALLOWANCE,
  CARD_LINK_FIRST_WEEK,
  type CardLinkAllowance,
} from "@shared/cardLinks";
import { setComputerLocale } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShareDaysSelect } from "./ShareDaysSelect";

/**
 * The ask: a sharer in the first week saw 7 days as the most a link could last and wanted a 30-day option. The chosen
 * answer keeps the first week's 7 days and lists 14 and 30 days unavailable, naming the day they open
 * (docs/card-links.md, "The Share panel").
 */

/** Noon, so the week's end reads December 26 in every time zone the runner may have. */
const WEEK_ENDS = new Date(2026, 11, 26, 12, 0).getTime();

type Shown = { days: number; available: boolean; words: string };

function lengths(allowance: CardLinkAllowance): Shown[] {
  const html = renderToStaticMarkup(
    <ShareDaysSelect allowance={allowance} days={30} onChange={() => {}} />,
  );
  return [...html.matchAll(/<option value="(\d+)"([^>]*)>([^<]*)<\/option>/g)].map(
    ([, days, attributes, words]) => ({
      days: Number(days),
      available: !/\bdisabled\b/.test(attributes ?? ""),
      words: words ?? "",
    }),
  );
}

const open = (days: number): Shown => ({
  days,
  available: true,
  words: m.cardShareDayCount({ count: days }),
});

beforeEach(() => setComputerLocale("en-US"));
afterEach(() => setComputerLocale(undefined));

describe("the Share panel's Link lasts list", () => {
  it("in the first week, lists 14 and 30 days unavailable, naming the day the week ends", () => {
    expect(
      lengths({
        inUse: 1,
        links: CARD_LINK_FIRST_WEEK.links,
        days: CARD_LINK_FIRST_WEEK.days,
        grows: WEEK_ENDS,
      }),
    ).toEqual([
      open(1),
      open(3),
      open(7),
      {
        days: 14,
        available: false,
        words: m.cardShareDayCountFrom({ count: 14, date: "December 26" }),
      },
      {
        days: 30,
        available: false,
        words: m.cardShareDayCountFrom({ count: 30, date: "December 26" }),
      },
    ]);
  });

  it("before the first link, lists 14 and 30 days unavailable until the first week is over", () => {
    expect(
      lengths({ inUse: 0, links: CARD_LINK_FIRST_WEEK.links, days: CARD_LINK_FIRST_WEEK.days }),
    ).toEqual([
      open(1),
      open(3),
      open(7),
      { days: 14, available: false, words: m.cardShareDayCountAfterFirstWeek({ count: 14 }) },
      { days: 30, available: false, words: m.cardShareDayCountAfterFirstWeek({ count: 30 }) },
    ]);
  });

  it("after the first week, offers every length up to 30 days", () => {
    expect(lengths({ inUse: 1, ...CARD_LINK_ALLOWANCE })).toEqual([
      open(1),
      open(3),
      open(7),
      open(14),
      open(30),
    ]);
  });
});
