import { describe, expect, it } from "vitest";
import { type WorkDeviceLink, WorkDevices } from "./workDevices";

/**
 * Outside request #1958: the home keeps one `inf:session:copy` order in
 * flight per computer across every record it holds there, asks each order
 * once in the order it was queued, and goes on past a failed one
 * (docs/helper.md, "The record's copy").
 *
 * Bounded check: every run of up to three orders, each to one of two
 * computers and each answered or failed, in every order in which they are
 * queued and their computers answer.
 */

type Asked = { device: string; order: number; settle: () => void };
type Step = { kind: "queue" } | { kind: "answer"; at: number };

const DEVICES = ["mac-mini", "linux-box"];

/** Lets every promise the lane chains settle before the next step. */
async function drain(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

/** Every assignment of `n` orders to the computers, with each answered (true) or failed. */
function runsOf(n: number): { device: string; ok: boolean }[][] {
  if (n === 0) return [[]];
  return runsOf(n - 1).flatMap((run) =>
    DEVICES.flatMap((device) => [true, false].map((ok) => [...run, { device, ok }])),
  );
}

/**
 * Plays one run: steps the schedule names, then whatever step comes first
 * (queue the next order, else answer the oldest ask). Answers the steps
 * that were open at each choice past the schedule, for the search to branch on.
 */
async function play(
  orders: { device: string; ok: boolean }[],
  schedule: Step[],
): Promise<{ branches: Step[][]; problems: string[] }> {
  const asked: Asked[] = [];
  const problems: string[] = [];
  const link: WorkDeviceLink = {
    ask: (device, channel, args) => {
      if (channel !== "inf:session:copy") throw new Error(`asked ${channel}`);
      const order = Number((args as [{ task: string }])[0].task.slice(2));
      return new Promise((resolve, reject) => {
        asked.push({
          device,
          order,
          settle: () =>
            orders[order]?.ok
              ? resolve({
                  files: [{ name: `o-${order}.jsonl`, size: 2, offset: 0, data: "e30=" }],
                  more: false,
                })
              : reject(new Error(`order ${order} failed`)),
        });
      });
    },
    onWorkDevice: () => () => {},
    onViewDevice: () => () => {},
  };
  const devices = new WorkDevices();
  devices.attach(link);
  const outcomes = new Map<number, string>();
  const asks: number[] = [];
  let queued = 0;
  const open: Asked[] = [];
  const branches: Step[][] = [];
  const taken: Step[] = [];
  const options = (): Step[] => [
    ...(queued < orders.length ? [{ kind: "queue" } as const] : []),
    ...open.map((_, at) => ({ kind: "answer", at }) as const),
  ];
  for (let step = 0; ; step += 1) {
    const choices = options();
    if (choices.length === 0) break;
    const chosen = schedule[step] ?? choices[0];
    if (!chosen) break;
    if (step >= schedule.length)
      for (const other of choices.slice(1)) branches.push([...taken, other]);
    taken.push(chosen);
    if (chosen.kind === "queue") {
      const order = queued;
      queued += 1;
      const device = orders[order]?.device ?? "";
      void devices
        .askCopy(device, () => {
          asks.push(order);
          return [{ task: `o-${order}`, from: [] }];
        })
        .then(
          (answer) => outcomes.set(order, `answered ${answer.files[0]?.name}`),
          (caught: Error) => outcomes.set(order, caught.message),
        );
    } else {
      const [answered] = open.splice(chosen.at, 1);
      answered?.settle();
    }
    await drain();
    for (const ask of asked.splice(0)) open.push(ask);
    for (const device of DEVICES) {
      const inFlight = open.filter((ask) => ask.device === device).length;
      if (inFlight > 1) problems.push(`${inFlight} orders in flight to ${device}`);
    }
  }
  // Each computer is asked every order queued for it, once and in the order queued.
  for (const device of DEVICES) {
    const want = orders.flatMap((order, at) => (order.device === device ? [at] : []));
    const got = asks.filter((order) => orders[order]?.device === device);
    if (got.join() !== want.join())
      problems.push(`${device} asked [${got.join()}], queued [${want.join()}]`);
  }
  // Each caller hears its own order's answer or failure.
  orders.forEach((order, at) => {
    const want = order.ok ? `answered o-${at}.jsonl` : `order ${at} failed`;
    if (outcomes.get(at) !== want) problems.push(`order ${at} heard ${outcomes.get(at)}`);
  });
  return { branches, problems };
}

describe("a computer's record-copy lane (#1958)", () => {
  it("keeps one copy order in flight per computer, each asked once in turn, past failures, in every order up to three", async () => {
    let runs = 0;
    const problems: string[] = [];
    for (let n = 1; n <= 3; n += 1)
      for (const orders of runsOf(n)) {
        const pending: Step[][] = [[]];
        for (let schedule = pending.pop(); schedule; schedule = pending.pop()) {
          const played = await play(orders, schedule);
          runs += 1;
          pending.push(...played.branches);
          for (const problem of played.problems)
            problems.push(`${JSON.stringify(orders)} ${JSON.stringify(schedule)}: ${problem}`);
        }
      }
    expect(problems.slice(0, 5)).toEqual([]);
    // 4 + 16 + 64 runs are the order lists alone, one schedule each; more says the search branched.
    expect(runs).toBeGreaterThan(84);
  });
});
