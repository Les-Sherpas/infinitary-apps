import type { WorkShape } from "@shared/routingPolicy";
import { savedStartNotice } from "../tasks/roomRetry";
import type { CrewCore } from "./crewCore";

/** The shape a start is weighed with when its record carries none yet. */
const UNSHAPED: WorkShape = { kind: "implement" };

/**
 * Failed starts that start again by themselves once the computer they run on
 * has room (docs/task-graph.md, "A start that found no room"). Each allowance
 * reading for a computer - this Mac's quota refresh, or a computer that runs
 * work sending its sign-ins - weighs every task whose start failed there for
 * want of room: where a start would now route, the task is queued on the go
 * it already had (`TaskStarts.retryForRoom`), and the ready sweep starts it.
 * A start that then fails again reaches the first mate as any queued start's
 * failure does.
 */
export class RoomRetries {
  /** Tasks a reading is being weighed for, so two readings never weigh one task at once. */
  private readonly weighing = new Set<string>();

  constructor(private readonly core: CrewCore) {}

  async read(deviceId: string): Promise<void> {
    const tasks = this.core.options.tasks;
    for (const record of tasks.listOpen()) {
      if (savedStartNotice(record.startNotice)?.room?.device !== deviceId) continue;
      if (this.weighing.has(record.id) || this.core.tasks.has(record.id)) continue;
      this.weighing.add(record.id);
      try {
        const model = await this.core.placement.ladderChoice(
          deviceId,
          record.shape ?? UNSHAPED,
          record.id,
        );
        if (this.core.disposed()) return;
        tasks.starts.retryForRoom(record.id, deviceId, model);
      } catch (caught) {
        console.warn("[crew] weighing a failed start's room failed:", caught);
      } finally {
        this.weighing.delete(record.id);
      }
    }
  }
}
