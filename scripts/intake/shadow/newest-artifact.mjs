/**
 * Prints the id of the newest run artifact of one name that has not expired, or nothing
 * (docs/outside-intake.md, "On GitHub, in shadow"): the list step's day ledger and window.
 */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitHubReader } from "./github.mjs";

/**
 * The newest unexpired artifact named `name`, or null. GitHub lists artifacts by id, and ids do not
 * follow creation: on 2026-12-24 one sorted below another made 46 minutes before it. So this reads
 * every page and compares creation times, never the list's order.
 */
export async function newestArtifact(gh, name) {
  const rows = await gh.readAll(`/{repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`, {
    key: "artifacts",
  });
  return rows
    .filter((row) => !row.expired)
    .reduce((newest, row) => (newest && Date.parse(newest.created_at) >= Date.parse(row.created_at) ? newest : row), null);
}

async function main() {
  const { values } = parseArgs({ options: { name: { type: "string" } } });
  if (!values.name) {
    console.error("Usage: newest-artifact.mjs --name NAME");
    process.exit(2);
  }
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const newest = await newestArtifact(gh, values.name);
  // Standard output holds only the id, which the workflow reads; the log gets the rest.
  console.error(newest ? `${values.name}: ${newest.id}, created ${newest.created_at}` : `${values.name}: none kept`);
  if (newest) console.log(newest.id);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
