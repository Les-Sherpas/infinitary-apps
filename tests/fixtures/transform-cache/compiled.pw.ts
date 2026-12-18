import { expect, test } from "@playwright/test";

test("a spec whose test imports a module only the worker loads", async () => {
  const { answer } = await import("./workerOnly.ts");
  expect(answer).toBe(42);
});
