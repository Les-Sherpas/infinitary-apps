Adds panels from a repository's own `.infinitary/panels/` folder and the panels a project runbook lists (`docs/project-files.md`, "Panels").
A panel in the panel list may carry the optional field `project`, the project whose repository brings it, which also names it as `by`; an older view draws it as an added plugin's panel with that owner word.
Such a panel may carry `asksMore: true`, a newer version asking to read or do more than was agreed; an older view draws the agreed version with no Allow.
Adds the request `inf:plugins:allow`, which puts up the add card for a project panel's newer version; a view sends it only for a panel that carries `asksMore`, which an older home never sends.
Adds the requests `inf:settings:project-panels:get`, `inf:settings:project-panels:set` and `inf:settings:project-panels:apply` for Settings' list of project panels; an older view never sends them.
A row of the off panels list may carry the optional field `project`, the project whose repository brings it; an older view lists it without that line.
