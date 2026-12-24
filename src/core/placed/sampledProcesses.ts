import { RESOURCE_MAX_AGE_MS } from "@shared/resources";
import {
  type ProcessesByPid,
  type ProcessReading,
  processesByPid,
  readProcesses,
} from "./processResources";

/**
 * The sampler's newest process table and when its reading began, so a claim
 * verifies a caller it already lists without another listing. A caller it does
 * not list, such as a wrapper born after the reading, or one asked about when
 * the table is no longer fresh, gets a new listing.
 */
export class SampledProcesses {
  private table: { rows: ProcessReading[]; byPid: ProcessesByPid; at: number } | undefined;

  constructor(
    private readonly now: () => number,
    private readonly list: () => Promise<ProcessReading[] | null> = readProcesses,
  ) {}

  /** Takes a reading's table; an unreadable one leaves no older one to verify callers by. */
  take(rows: ProcessReading[] | null, at: number): ProcessesByPid {
    const byPid = processesByPid(rows ?? []);
    this.table = rows ? { rows, byPid, at } : undefined;
    return byPid;
  }

  async rowsFor(pid: number): Promise<ProcessReading[] | null> {
    return this.fresh(pid)?.rows ?? this.list();
  }

  /** `rowsFor` by process number: the sampler's table is indexed once, not once per claim. */
  async byPidFor(pid: number): Promise<ProcessesByPid | null> {
    const table = this.fresh(pid);
    if (table) return table.byPid;
    const rows = await this.list();
    return rows && processesByPid(rows);
  }

  private fresh(pid: number): SampledProcesses["table"] {
    const table = this.table;
    if (!table?.byPid.has(pid)) return undefined;
    const age = this.now() - table.at;
    return age >= 0 && age <= RESOURCE_MAX_AGE_MS ? table : undefined;
  }
}
