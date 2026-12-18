/**
 * The tools of the 280-tool stand-in MCP server (mcpStandIn280.ts), apart
 * from the server so a browser test reads the same names without Node.
 */
export const RECORDS = [
  "issue",
  "project",
  "comment",
  "label",
  "milestone",
  "sprint",
  "board",
  "epic",
  "user",
  "team",
  "webhook",
  "attachment",
  "worklog",
  "version",
  "component",
  "workflow",
  "status",
  "priority",
  "filter",
  "dashboard",
  "gadget",
  "field",
  "screen",
  "scheme",
  "role",
  "group",
  "permission",
  "notification",
  "audit_record",
  "release",
  "deployment",
  "environment",
  "pipeline",
  "build",
  "test_run",
  "test_case",
  "requirement",
  "page",
  "space",
  "blog_post",
  "template",
  "macro",
  "watcher",
  "vote",
  "link",
  "remote_link",
  "time_entry",
  "invoice",
  "customer",
  "organization",
  "sla",
  "queue",
  "request_type",
  "knowledge_article",
  "asset",
  "automation_rule",
] as const;

export const VERBS = ["list", "get", "create", "update", "delete"] as const;
export type Verb = (typeof VERBS)[number];

export const toolName = (verb: Verb, record: string) =>
  `${verb}_${record}${verb === "list" ? "s" : ""}`;

export const words = (record: string) => record.replace(/_/g, " ");

export const toolTitle = (verb: Verb, record: string) =>
  `${verb[0]?.toUpperCase()}${verb.slice(1)} ${words(record)}${verb === "list" ? "s" : ""}`;
