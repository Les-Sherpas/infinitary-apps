# The Playwright command's test

`tests/playwright-command.test.ts` is an integration file.
It runs one Playwright listing of a fixture config through the journey runs' Playwright command,
beside a stand-in pnpm that starts its programs in a process group of their own,
and reads process groups with `ps`.
Its budget is the 5 s default (Mac fastest of three 0.26 s).
