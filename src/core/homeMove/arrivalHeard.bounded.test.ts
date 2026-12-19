import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_ARRIVE_ORDER, type HomeMoveOrderChannel } from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import {
  destination,
  firstMateAt,
  listensEverywhere,
  move,
  oldHome,
  ROOMY,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DEVICE, writeJson } from "../../../tests/helpers/workTakeoverWorld";
import { readInstalled, writeInstalled } from "../helper/background";
import { HandOverEnd } from "../helper/handOverEnd";
import { handedOverMoves, type workHomeMoves } from "../helper/movedHomeWork";
import { ARRIVED_FILE, HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import { UNHEARD_FILE } from "./handOver";

/**
 * Outside issue #2066: a move's old home that slept through the arrival
 * asked forever at 98%, since the destination's work service had already
 * set its grant and background start aside and ended. The rule, checked on
 * the real destination code (`IncomingHomeMove`, `HandOverEnd`,
 * `handedOverMoves`), joined as `src/core/helper/run.ts` joins them:
 *
 * 1. While the old home has no answer to its arrive, the work service runs,
 *    its grant and background start in place, so its next ask is answered.
 * 2. Every answer is the arrival, with the first mate answering here.
 * 3. Once the move's `inf:home:moved`, or a later home number, reaches the
 *    service, its grant and background start go aside and it ends.
 *
 * Bounded check: every order of up to `LONGEST` events - the old home
 * sleeping, waking, giving up (Start my first mate here again), asking the
 * arrive and losing the answer, hearing it, or hearing it while its
 * `inf:home:moved` is lost, and this computer shutting down and starting
 * again - from an arrival
 * the old home slept through, with Start at login on and off, each order
 * then closed by the old home waking and asking until it hears.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const LONGEST = 6;
/** The move's number, which its `inf:home:moved` tells; the old home's own is one less. */
const MOVED_NUMBER = 2;
/** The old home's number after Start my first mate here again. */
const STARTED_AGAIN_NUMBER = 3;
/** No ten-minute linger of `HandOverEnd` ends a run inside one check. */
const NO_LINGER = 2 ** 31 - 1;

type Event =
  | "sleep"
  | "wake"
  | "shut down"
  | "start up"
  | "give-up"
  | "ask, answer lost"
  | "ask, heard"
  | "ask, heard, moved lost";
const EVENTS: readonly Event[] = [
  "sleep",
  "wake",
  "shut down",
  "start up",
  "give-up",
  "ask, answer lost",
  "ask, heard",
  "ask, heard, moved lost",
];

/** One arrival as a real move leaves it, the old home asleep before the answer reached it. */
type Template = {
  work: string;
  unit: string;
  order: unknown;
  arrival: unknown;
};

async function arrivalTheOldHomeSleptThrough(): Promise<Template> {
  const finished: string[] = [];
  const to = destination(undefined, undefined, undefined, (homeData) => ({
    workDir: join(homeData, "work"),
    deviceId: () => DEVICE,
    stop: async () => {},
    resume: () => {},
    finished: () => finished.push("finished"),
  }));
  const work = join(to.homeData, "work");
  writeJson(join(work, "home.json"), { grant: "the work service's own" });
  const unit = join(to.root, "units", "infinitary-run.service");
  mkdirSync(join(to.root, "units"));
  writeFileSync(unit, "[Service]\n");
  writeInstalled(work, { service: { label: "infinitary-run", file: unit }, app: null });
  let order: unknown;
  const { outgoing } = move(oldHome(), to, {
    ask: async (_id, channel, args) => {
      const sent = JSON.parse(JSON.stringify(args));
      const answer = await to.incoming.answer(channel as HomeMoveOrderChannel, sent);
      if (channel !== HOME_ARRIVE_ORDER) return JSON.parse(JSON.stringify(answer));
      order = sent;
      return new Promise(() => {});
    },
  });
  await outgoing.start("mini");
  await vi.waitFor(() => expect(to.started).toHaveLength(1), { timeout: 20_000 });
  const [moveId] = readdirSync(join(work, HOME_ARRIVING_DIR));
  const folder = join(work, HOME_ARRIVING_DIR, moveId as string);
  await vi.waitFor(() => expect(existsSync(join(folder, ARRIVED_FILE))).toBe(true));
  expect(existsSync(join(folder, UNHEARD_FILE))).toBe(true);
  expect(finished).toEqual([]);
  to.firstMate.stop();
  return {
    work,
    unit,
    order,
    arrival: JSON.parse(readFileSync(join(folder, ARRIVED_FILE), "utf8")),
  };
}

/** A work run as `startHelper` makes one: its move side, its end and what it hears of its home. */
type Service = {
  incoming: IncomingHomeMove;
  end: HandOverEnd;
  moves: ReturnType<typeof handedOverMoves>;
  handedOver: boolean;
  alive: boolean;
};

/** This computer and the old home, from the template's arrival, for one order of events. */
class World {
  readonly homeData: string;
  readonly work: string;
  readonly unit: string;
  readonly firstMate: ReturnType<typeof firstMateAt>;
  service: Service | null = null;
  /** Whether this computer is on. */
  on = true;
  /** The old home: awake, still asking the arrive, a home at all, and the number it says. */
  awake = false;
  asking = true;
  home = true;
  homeNumber = MOVED_NUMBER - 1;
  /** Whether the old home's link to the work service is up. */
  linked = false;
  /** The move's `inf:home:moved` reached the work service. */
  toldMoved = false;
  readonly broken: string[] = [];

  constructor(
    template: Template,
    readonly atLogin: boolean,
  ) {
    const root = scratchDir("infinitary-arrival-heard-");
    this.homeData = join(root, "data");
    this.work = join(this.homeData, "work");
    cpSync(template.work, this.work, { recursive: true });
    this.unit = join(root, "units", "infinitary-run.service");
    cpSync(template.unit, this.unit);
    writeInstalled(this.work, { service: { label: "infinitary-run", file: this.unit }, app: null });
    this.firstMate = firstMateAt(this.homeData);
  }

  grantInPlace(): boolean {
    return existsSync(join(this.work, "home.json"));
  }

  startInPlace(): boolean {
    return existsSync(this.unit) && readInstalled(this.work).service?.file === this.unit;
  }

  /** The service starts at boot, as its background start does, only with its grant and start in place. */
  boot(): void {
    if (!this.grantInPlace() || !this.startInPlace()) return;
    const service = { handedOver: false, alive: true } as Service;
    service.end = new HandOverEnd({
      workDir: this.work,
      inReach: () => this.linked,
      end: () => {
        service.alive = false;
        if (this.service === service) this.linked = false;
      },
      lingerMs: NO_LINGER,
    });
    service.incoming = new IncomingHomeMove({
      homeData: this.homeData,
      arrivingDir: join(this.work, HOME_ARRIVING_DIR),
      homeDir: this.homeData,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => ["192.168.1.30:47213"],
      reach: listensEverywhere(() => ["192.168.1.30:47213"]),
      background: true,
      free: () => ROOMY,
      startHome: async () => {
        await this.firstMate.start();
        return true;
      },
      handOver: {
        workDir: this.work,
        deviceId: () => DEVICE,
        stop: async () => {},
        resume: () => {},
        finished: () => {
          service.handedOver = true;
          service.end.finished();
        },
      },
      log: () => {},
    });
    const own: ReturnType<typeof workHomeMoves> = {
      homeNumber: MOVED_NUMBER - 1,
      movedHere: () => null,
      onHomeNumber: () => {},
      heardTakeOver: null,
      onTakeOver: () => {},
    };
    service.moves = handedOverMoves(
      own,
      () => service.handedOver,
      (homeNumber) => service.incoming.oldHomeHeard(homeNumber),
    );
    this.service = service;
    if (service.incoming.holdsHandOver()) service.handedOver = true;
    service.incoming.finishHandOvers();
  }

  /** The service's link comes up whenever both ends run; a welcome says the old home's number. */
  link(): void {
    const service = this.service;
    if (this.linked || !this.awake || !this.home || !service?.alive) return;
    this.linked = true;
    if (this.homeNumber > MOVED_NUMBER - 1) service.moves.onHomeNumber?.(this.homeNumber);
  }

  /** The link drops: a run that handed its work over lets go (`run.ts`, `onState`). */
  unlink(): void {
    if (!this.linked) return;
    this.linked = false;
    const service = this.service;
    if (service?.alive && service.handedOver) service.end.letGo();
  }

  enabled(): Event[] {
    return EVENTS.filter((event) => {
      switch (event) {
        case "sleep":
          return this.awake && this.home;
        case "wake":
          return !this.awake && this.home;
        case "shut down":
          return this.on;
        case "start up":
          return !this.on;
        case "give-up":
          return this.awake && this.asking && !this.linked;
        default:
          return this.linked && this.asking;
      }
    });
  }

  async apply(event: Event, template: Template): Promise<void> {
    switch (event) {
      case "sleep":
        this.awake = false;
        this.unlink();
        break;
      case "wake":
        this.awake = true;
        break;
      case "shut down":
        this.on = false;
        this.firstMate.stop();
        if (this.service) this.service.alive = false;
        this.linked = false;
        this.service = null;
        break;
      case "start up":
        this.on = true;
        if (this.atLogin) await this.firstMate.start();
        this.boot();
        break;
      case "give-up":
        this.asking = false;
        this.homeNumber = STARTED_AGAIN_NUMBER;
        break;
      default:
        await this.ask(event, template);
    }
    this.link();
    this.check();
  }

  private async ask(event: Event, template: Template): Promise<void> {
    const service = this.service as Service;
    const answer = await service.incoming.answer(HOME_ARRIVE_ORDER, template.order);
    if (JSON.stringify(answer) !== JSON.stringify(template.arrival))
      this.broken.push(`rule 2: answered ${JSON.stringify(answer)}`);
    if (!(await service.incoming.firstMateRunning()))
      this.broken.push("rule 2: answered with no first mate answering here");
    if (event === "ask, answer lost") {
      this.unlink();
      return;
    }
    this.asking = false;
    this.home = false;
    // `HomeLink.moved` hears the number first, then closes to dial the new home.
    if (event === "ask, heard") {
      service.moves.onHomeNumber?.(MOVED_NUMBER);
      this.toldMoved = true;
    }
    this.unlink();
  }

  check(): void {
    const service = this.service;
    // Off, the service starts again with this computer, from its grant and start.
    const answers = (service?.alive || !this.on) && this.grantInPlace() && this.startInPlace();
    if (this.asking && !answers)
      this.broken.push(
        `rule 1: the old home asks, and the service ${service?.alive ? "runs" : "does not run"}, grant ${this.grantInPlace() ? "in place" : "aside"}, start ${this.startInPlace() ? "in place" : "aside"}`,
      );
    const heard = this.toldMoved || (this.homeNumber === STARTED_AGAIN_NUMBER && this.linked);
    if (heard && (this.grantInPlace() || this.startInPlace()))
      this.broken.push("rule 3: heard, and the service keeps its grant or start");
    if (heard && service?.alive && !service.end.ending)
      this.broken.push("rule 3: heard, and the service runs on with no end");
    // The move's frame closes the link to dial the new home, which lets the run go.
    if (this.toldMoved && service?.alive)
      this.broken.push("rule 3: told it moved, and the service still runs");
  }

  /** The order's close: the old home wakes and asks until it hears. */
  async close(template: Template): Promise<void> {
    if (!this.on) await this.apply("start up", template);
    if (this.home && !this.awake) await this.apply("wake", template);
    if (this.asking && this.linked) await this.apply("ask, heard", template);
    if (this.asking) this.broken.push("closing: the old home still has no answer");
    this.firstMate.stop();
  }
}

describe("a move's arrival the old home slept through (#2066)", () => {
  it(`stays answered until the old home hears it, in every order of up to ${LONGEST} events, with Start at login on and off`, async () => {
    const template = await arrivalTheOldHomeSleptThrough();
    const broken: string[] = [];
    const taken = new Set<Event>();
    let orders = 0;

    const run = async (atLogin: boolean, events: Event[]): Promise<Event[]> => {
      const world = new World(template, atLogin);
      // The arrive started the first mate before the old home slept.
      await world.firstMate.start();
      world.boot();
      world.check();
      for (const event of events) await world.apply(event, template);
      const next = world.enabled();
      await world.close(template);
      orders += 1;
      for (const line of world.broken)
        broken.push(
          `${atLogin ? "start at login" : "no start at login"}, ${events.join(" > ") || "nothing"}: ${line}`,
        );
      return next;
    };
    const explore = async (atLogin: boolean, events: Event[]): Promise<void> => {
      const next = await run(atLogin, events);
      if (events.length === LONGEST) return;
      for (const event of next) {
        taken.add(event);
        await explore(atLogin, [...events, event]);
      }
    };
    for (const atLogin of [true, false]) await explore(atLogin, []);

    expect(broken).toEqual([]);
    expect([...taken].sort()).toEqual([...EVENTS].sort());
    expect(orders).toBeGreaterThan(EVENTS.length);
  }, 35_000);
});
