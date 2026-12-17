/**
 * The code that starts this computer's own core and opens its connection, in
 * one chunk that ./app.ts loads by dynamic import only when this process
 * starts the core. A window beside a run, or viewing another computer's first
 * mate, never loads it (docs/architecture.md, "Loading the main code");
 * tests/window-loads-no-core.test.ts holds the built window to that.
 */
export { startCore } from "@core/index";
export { openHomeConnection } from "./homeConnection";
