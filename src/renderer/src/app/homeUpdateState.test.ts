import type { HomeUpdate } from "@shared/homeUpdate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkHomeUpdate, readHomeUpdate, useHomeUpdateState } from "./homeUpdateState";

const KNOWN: HomeUpdate = {
  version: "0.8.20-alpha.211",
  channel: "alpha",
  offered: null,
  step: "current",
  waitingFor: [],
  stops: { tasks: [], jobs: 0 },
  problem: null,
  checkedAt: 1_796_000_000_000,
};
const ANSWERED_SINCE: HomeUpdate = {
  ...KNOWN,
  offered: "0.8.20-alpha.213",
  step: "offered",
  checkedAt: 1_796_000_060_000,
};

const home = { status: vi.fn(async () => KNOWN), check: vi.fn(async () => KNOWN) };
beforeEach(() => {
  vi.stubGlobal("window", { infinitary: { update: { home } } });
  useHomeUpdateState.setState({ update: KNOWN, checkFailed: false, checking: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  home.status.mockReset();
  home.check.mockReset();
});

// INF-14651's plan, the captain's "doesn't even allow manual checking for update": the row says a
// check failed only while that is so. It stood beside a version a later reading had found.
it("says a check failed until a later reading's source answered since", async () => {
  home.check.mockResolvedValue(KNOWN);
  await checkHomeUpdate();
  expect(useHomeUpdateState.getState()).toMatchObject({ checkFailed: true, checking: false });
  home.status.mockResolvedValue(KNOWN);
  await readHomeUpdate();
  expect(useHomeUpdateState.getState().checkFailed).toBe(true);
  home.status.mockResolvedValue(ANSWERED_SINCE);
  await readHomeUpdate();
  expect(useHomeUpdateState.getState()).toMatchObject({
    checkFailed: false,
    update: { offered: "0.8.20-alpha.213" },
  });
});

it("says a check failed when the row read the known update again while it was asked", async () => {
  let refuse!: (error: Error) => void;
  home.check.mockReturnValue(
    new Promise((_resolve, reject) => {
      refuse = reject;
    }),
  );
  const checking = checkHomeUpdate();
  home.status.mockResolvedValue(KNOWN);
  await readHomeUpdate();
  refuse(new Error("the home did not answer"));
  await checking;
  expect(useHomeUpdateState.getState().checkFailed).toBe(true);
});

// The check command outside Settings opens the row, whose own read starts while the check is out.
it("keeps a check's answer over the reads sent while it was asked", async () => {
  let answer!: (update: HomeUpdate) => void;
  home.check.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const checking = checkHomeUpdate();
  home.status.mockResolvedValue(KNOWN);
  await readHomeUpdate();
  let answerLate!: (update: HomeUpdate) => void;
  home.status.mockReturnValue(
    new Promise((resolve) => {
      answerLate = resolve;
    }),
  );
  const late = readHomeUpdate();
  answer(ANSWERED_SINCE);
  await checking;
  answerLate(KNOWN);
  await late;
  expect(useHomeUpdateState.getState()).toMatchObject({
    checkFailed: false,
    checking: false,
    update: { offered: "0.8.20-alpha.213", checkedAt: 1_796_000_060_000 },
  });
});
