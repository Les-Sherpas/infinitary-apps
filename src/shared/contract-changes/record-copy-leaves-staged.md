# The record's copy can leave staged skills out

`inf:session:copy` takes an optional `withoutStaged: true`: the computer then answers no file under the task's `sessions/staged` folder or the shared staging folders earlier versions used (`project-skills`, `personal-skills`, `runbook-files`, `runbook-skills`), so linked skill folders never reach the home as whole files (#1997).
A home sends `withoutStaged` only to a computer that lists this change, and before its first such copy of a task it removes its own copy of those folders and names none of their files in `from`.
A computer without the change reads no `withoutStaged`, so a home asks it as before and keeps copying its staged skills.
An older home sends no `withoutStaged`, and a computer with the change answers it as before.
