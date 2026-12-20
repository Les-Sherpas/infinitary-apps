# What `npm pack --json` prints

The standard output of `npm pack <folder> --ignore-scripts --json` for one small package folder, `@acme/token-meter` 2.0.0, under Node 24.15.0 on a Mac, read by `src/core/plugins/pluginSource.test.ts`.
Each npm version was installed in a scratch folder and put first on the search path.

- `npm-11.21.3-folder.json`: npm 11.21.3 prints an array with one entry per package packed.
- `npm-12.2.3-folder.json`: npm 12.2.3 prints an object keyed by package name, the same entry under its name.

Both pack the same files, so both name the same tarball and integrity.
