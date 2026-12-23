import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim after the spawn citations and review-window reads took out of tool text what the
  // core's GUIDES line, a guide, a wake or another parameter already says, and moved a create_task
  // sentence and a required action's first check into the guide whose moment they belong to.
  {
    rule: "a rigor or delivery ask may come from a standing direction cited in direction",
    home: { tool: "spawn_crewmate", parameter: "direction" },
    says: "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words",
  },
  {
    rule: "the start-plan guide is read before any start_plan",
    home: "core",
    says: "start-plan - before update_task start_plan;",
  },
  {
    rule: "spawn_crewmate's start_after queues the work, and without it the work starts now",
    home: { tool: "spawn_crewmate", parameter: "start_after" },
    says: "Queue this work instead of starting it now, until one of these.",
  },
  {
    rule: "a branch the captain names for one piece of work wins over the project's working branch",
    home: { guide: "delivery" },
    says: "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch",
  },
  {
    rule: "an offer's reach is a project's id, everywhere or captain (First mate only)",
    home: { wake: "flagged correction" },
    says: "is for that project (inspect's sourceProject); a rule about how any work is done is everywhere; a rule about how you run the work, such as routing, merges and starts, is captain (First mate only).",
  },
  {
    rule: "when-ready work starts once its blocks and holds clear",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "when-ready starts when blocks/holds clear.",
  },
  {
    rule: "when-ready work declares its blocked_by, on create_task and update_task alike",
    home: { tool: "create_task", parameter: "blocked_by" },
    says: "Required for when-ready; [] declares none.",
  },
  {
    rule: "a task whose close ends held work's wait is linked that turn and the hold lifted",
    home: { guide: "delivery" },
    says: "When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing.",
  },
  {
    rule: "before declaring a required action, check access, tools and whether its criterion already holds",
    home: { guide: "required-actions" },
    says: "Check available access and tools first, and whether the criterion already holds: declare no step already done.",
  },
  {
    rule: "the task-settings guide is read before setting crew speed, Decision cards, cost limit, runs_on or a model, or moving work",
    home: "core",
    says: "task-settings - before setting work's model, crew speed, Decision cards, cost limit or runs_on, or moving it to another model, computer or repository;",
  },
  {
    rule: "the delivery guide is read for a hold, a review or a branch the captain names",
    home: "core",
    says: "delivery - a hold, a review, a blocker, a missing required document, a circular-wait refusal or rigor beyond the rules above, a wait between tasks, or a branch the captain names for work;",
  },
  {
    rule: "the outside-actions guide is read for a side_effect task and its moment",
    home: "core",
    says: "outside-actions - an outside action waiting on work finishing (also when its waits closed with nothing merged), a tag wait, or whether merged work shipped",
  },
  {
    rule: "the required-actions guide is read before declaring a card's required_actions",
    home: "core",
    says: "required-actions - before declaring a card's required_actions;",
  },
  {
    rule: "start_after's after_task waits as a blocked_by entry does, for the named task to close",
    home: { tool: "spawn_crewmate", parameter: "blocked_by" },
    says: "Task ids or keys that must close before this work starts; queues it instead of starting now",
  },
  {
    rule: "the host checks a filed task's basis and ignores one it cannot verify",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "Name it only when that task carries it; the host ignores an unverified basis.",
  },
] satisfies LedgerEntry[];
