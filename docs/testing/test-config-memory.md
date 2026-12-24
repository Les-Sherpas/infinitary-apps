# What the test config costs each run

Vite bundles `vitest.config.ts` with every project file it reaches before each run, so a module the config imports is paid for by every run, one of a single file included.
`src/shared/plugins/frameFocusFeature.ts` holds one constant in a file that imports nothing for that reason:
through `containment.ts` the config reached every language's translations,
about 3 GiB of a one-file run.
`tests/focused-tests-run.test.ts` loads the config through Vite and refuses a megabyte or more of bundled source.
The memory `pnpm test` and `pnpm test:repeats` ask the line for was set from readings taken before that, so a run asks for more than it uses.
