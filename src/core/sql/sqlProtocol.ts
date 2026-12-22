import type { SqlAnswer } from "@shared/personal/contracts";
import type { SqlRequest } from "@shared/sql";
import type { SqlForm } from "./sqlEngine";

/**
 * The core to the query process: open once, then one query at a time. An
 * agents' query carries the tasks whose words it holds back (`READER_HOLD`).
 */
export type SqlParentMessage =
  | { type: "open"; path: string; form?: SqlForm }
  | { type: "query"; id: number; request: SqlRequest; held?: Record<string, number> };

export type SqlChildMessage =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "answer"; id: number; answer: SqlAnswer }
  | { type: "error"; id: number; message: string };
