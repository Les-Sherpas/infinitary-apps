import { afterAll, afterEach, expect, vi } from "vitest";

// Shared-code unit and contract/math tests are allowed to reuse module loading, not mutate
// process state. Report changed names only: environment values can be secrets.
// The Claude SDK sets NoDefaultCurrentDirectoryInExePath=1 on import, and crew shells already
// hold that value, so the write would change nothing there and pass locally while failing on
// CI. Clearing it first makes the guard see the write on every computer.
delete process.env.NoDefaultCurrentDirectoryInExePath;
const environment = { ...process.env };
// Vitest's module runner maps each stack to source lines through
// Error.prepareStackTrace. A file that replaces it, as builder-util's
// source-map-support install does, leaves every later file in the worker
// naming compiled lines, in its failures and in the statement census.
const globals = {
  Date,
  dateNow: Date.now,
  random: Math.random,
  setTimeout,
  setInterval,
  prepareStackTrace: Error.prepareStackTrace,
};

// vi.mock("node:fs", { spy: true }) wraps Node's own fs functions and every method
// along its stream classes' prototype chains in place, and nothing unwraps them
// after the file: a later file in the worker then waits forever on a file
// stream's for-await. getBuiltinModule reads the real objects, past any mock.
const nodeFs = process.getBuiltinModule("node:fs");
const nodeStream = process.getBuiltinModule("node:stream");
const nodeObjects = new Map<object, string>([
  [nodeFs, "node:fs"],
  [nodeFs.promises, "node:fs/promises"],
]);
for (const type of [
  nodeFs.ReadStream,
  nodeFs.WriteStream,
  nodeFs.Stats,
  nodeFs.Dirent,
  nodeFs.Dir,
  nodeStream.PassThrough,
]) {
  for (let proto = type.prototype; proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
    if (!nodeObjects.has(proto)) nodeObjects.set(proto, `${proto.constructor.name}.prototype`);
}

function nodeObjectsHoldingMocks() {
  return [...nodeObjects]
    .filter(([object]) =>
      Reflect.ownKeys(object).some((key) => {
        const property = Object.getOwnPropertyDescriptor(object, key);
        return property !== undefined && "value" in property && vi.isMockFunction(property.value);
      }),
    )
    .map(([, name]) => name);
}

function assertNoLeaks() {
  const names = new Set([...Object.keys(environment), ...Object.keys(process.env)]);
  expect([...names].filter((name) => process.env[name] !== environment[name])).toEqual([]);
  expect(globalThis.Date).toBe(globals.Date);
  expect(Date.now).toBe(globals.dateNow);
  expect(Math.random).toBe(globals.random);
  expect(globalThis.setTimeout).toBe(globals.setTimeout);
  expect(globalThis.setInterval).toBe(globals.setInterval);
  expect(
    Error.prepareStackTrace,
    "this file replaced Error.prepareStackTrace for the whole worker: list it in vitest.config.ts's isolatedUnit",
  ).toBe(globals.prepareStackTrace);
  expect(
    nodeObjectsHoldingMocks(),
    "this file left mocks on Node's own fs or stream objects for the whole worker: list it in vitest.config.ts's isolatedUnit",
  ).toEqual([]);
}

afterEach(assertNoLeaks);
// Registered before the file hooks, so this also checks mutations in teardown.
afterAll(assertNoLeaks);
