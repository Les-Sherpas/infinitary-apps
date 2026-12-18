# Forge templates name where an artifact id comes from and the log read's cap

INF-15099, filed from INF-14533's reading of a second alpha day of crewmate commands: 55 of Claude's 113 malformed command lines that day came from two forge templates.
23 lines in 22 tasks ran `infinitary-forge-axi artifact --run-id N --artifact-id 0 --list`, reading `--list` as listing a run's artifacts, and were refused because an artifact id is at least 1.
About 31 lines asked `infinitary-forge-axi workflow` for `--limit` 550 to 100,000 and were refused because a log read takes at most 500 lines.
The templates read `--artifact-id <artifactId> [--list]` and `[--limit <limit>]`, so neither said where the id comes from nor what the cap is.

## What a crewmate now reads

- download_artifact's `artifactId` has a description: "From <forge read> of run artifacts; list needs it", with forge read named in the reader's words (`github_read` on tools, `infinitary-forge-axi read` on commands).
  On commands it is 62 characters, so the call template shows it as `--artifact-id`'s placeholder (`templatePlaceholder`, at most 64).
  Home: the field's description in `downloadArtifactToolFor` (`src/core/pi/forgeTools.ts`).
- read_workflow's `limit` has a description: "Log lines per page: 1 to 500, default 200", which the template shows as `--limit`'s placeholder.
  Home: the field's description in `readWorkflowToolFor`; the tool's description no longer repeats "(default 200, max 500)".

Nothing changes in what either verb accepts: `--list` still lists one artifact's files and still needs its id, and a log read still pages at most 500 lines.
The first mate's prompt and tools are unchanged; it holds neither tool.

The commands block for a crewmate holding every bridged tool grows by 88 characters, about 22 tokens.
On tools, the two tools' description and schemas grow by 100 characters, about 25 tokens, the two field descriptions less the parenthesis moved out of read_workflow's description.

## Marked served sentences

From `node scripts/served-sentences.ts`:

1. tool read_workflow
   - Before: jobId reads run/version, steps and numbered log lines from 1-based offset (default 1), up to limit (default 200, max 500) and 20,000 chars (nextOffset continues; lines >2,000 chars clipped; logs >8 MiB refused; offset/limit need jobId).
   - After: jobId reads run/version, steps and numbered log lines from 1-based offset (default 1), up to limit and 20,000 chars (nextOffset continues; lines >2,000 chars clipped; logs >8 MiB refused; offset/limit need jobId).
   - Mark: moved, "(default 200, max 500)" to limit's description ("Log lines per page: 1 to 500, default 200").
2. command infinitary-forge-axi workflow
   - Before and after as 1.
   - Mark: moved, as 1, to `--limit`'s description.

Added: limit's description on read_workflow and `--limit`, and artifactId's on download_artifact and `--artifact-id`.
