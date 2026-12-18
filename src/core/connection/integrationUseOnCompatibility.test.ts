import {
  type IntegrationsView,
  integrationsViewSchema,
  integrationViewSchema,
} from "@shared/integrations";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// A row's Use on (`integration-use-on`, an integration account limited to
// chosen projects): a view from before reads each integration row strictly,
// so it is never answered or pushed the Use on fields and reads the rows as
// before; a view naming the change reads them.
it("leaves a row's Use on out for a view without the change", async () => {
  const listed: IntegrationsView = {
    integrations: [
      {
        id: "mcp-notes",
        kind: "mcp",
        name: "Notes",
        account: null,
        health: "ok",
        paused: false,
        takesUseOn: true,
        several: true,
        actions: [],
      },
      {
        id: "mcp-work-notes",
        kind: "mcp",
        name: "Work notes",
        account: null,
        health: "ok",
        paused: false,
        takesUseOn: true,
        useOn: ["acme-api"],
        several: true,
        actions: [],
      },
      {
        id: "mcp-calendar",
        kind: "mcp",
        name: "Calendar",
        account: null,
        health: "ok",
        paused: false,
        takesUseOn: true,
        useOnUnread: true,
        actions: [],
      },
    ],
    addable: [],
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:integrations:list") return listed;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const changes = ["mcp-command-edit", "integration-sign-in-attempts", "integration-runs-at"];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, { changes: [...changes, "integration-use-on"] });
  const olderView = integrationsViewSchema.extend({
    integrations: z.array(
      integrationViewSchema
        .omit({ takesUseOn: true, useOn: true, useOnUnread: true, several: true })
        .strict(),
    ),
  });
  const asOlder = {
    ...listed,
    integrations: listed.integrations.map(
      ({ takesUseOn: _t, useOn: _u, useOnUnread: _r, several: _s, ...row }) => row,
    ),
  };
  expect(olderView.parse(await older.invoke("inf:integrations:list", []))).toEqual(asOlder);
  expect(await current.invoke("inf:integrations:list", [])).toEqual(listed);
  at.events.emit("inf:integrations", listed);
  const pushed = await older.push((push) => push.channel === "inf:integrations");
  expect(olderView.parse(pushed.payload)).toEqual(asOlder);
  expect((await current.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    listed,
  );
  await older.close();
  await current.close();
});
