import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { customExactProfile } from "@shared/customApi";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import {
  customChatCall,
  customChatText,
  customResponsesCall,
  customResponsesText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import { customCapabilities, customCapabilityProfiles, customPiModel } from "./customApiModels";
import type { CustomApiProtocol } from "./customApiProtocol";
import { createPiSessionFactory } from "./session";

/**
 * Outside issue #2077, reproduced by INF-15459's lab: a custom Chat connection
 * to a router that is not OpenRouter, saved with the OpenRouter profile Save
 * picks for deepseek/deepseek-v4.1-flash, passed Save's check, then every crew
 * turn failed with 400 "Cannot use strict tool with non-strict tool in the same
 * request". The profile's strict-tool flag reached the router, and Pi marks
 * only read, edit and write strict.
 */

const MODEL = "deepseek/deepseek-v4.1-flash";
const REFUSAL = "Cannot use strict tool with non-strict tool in the same request";
type SeenTool = { name: string; strict: unknown };

/** A router that refuses a request whose tools mix strict true with anything else. */
async function mixRefusingRouter(protocol: "openai-completions" | "openai-responses") {
  const seen: { tools: SeenTool[]; check: boolean }[] = [];
  const chat = protocol === "openai-completions";
  const server: Server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const transcript = JSON.stringify(body);
    const check = transcript.includes("synthetic API connection check");
    const tools: SeenTool[] = (Array.isArray(body.tools) ? body.tools : []).map(
      (tool: {
        name?: string;
        strict?: unknown;
        function?: { name?: string; strict?: unknown };
      }) => {
        const fn = chat ? (tool.function ?? {}) : tool;
        return { name: String(fn.name), strict: "strict" in fn ? fn.strict : "absent" };
      },
    );
    seen.push({ tools, check });
    const strict = tools.filter((tool) => tool.strict === true).length;
    if (strict > 0 && strict < tools.length) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: REFUSAL, type: "invalid_request_error" } }));
      return;
    }
    const answered =
      transcript.includes('"role":"tool"') || transcript.includes('"type":"function_call_output"');
    const text = chat ? customChatText : customResponsesText;
    const call = chat ? customChatCall : customResponsesCall;
    if (check && transcript.includes("data:image/png;base64,"))
      return sendCustomStream(res, text("unknown"));
    if (answered) return sendCustomStream(res, text(check ? "FIRSTMATE_CUSTOM_API_OK" : "Done."));
    sendCustomStream(
      res,
      check
        ? call("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}')
        : call("session_echo", '{"text":"session-value"}', "work_call"),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("the router has no port");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    seen,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Saves the connection through Save's own check, then runs one crew-shaped turn on it. */
async function saveThenCrewTurn(
  protocol: "openai-completions" | "openai-responses",
  profile: string,
) {
  const router = await mixRefusingRouter(protocol);
  try {
    const world = vault();
    const draft = world.vault.customPrepare({
      ...input(router.baseUrl, protocol),
      models: [{ id: MODEL, context: 131_072, output: 16_384, reasoningProfile: profile }],
    });
    await world.vault.customCheck(draft.draftId ?? "", MODEL);
    const account = await world.vault.customSave(draft.draftId ?? "", false);
    const runtime = await world.vault.runtimeFor(account.id);
    const factory = createPiSessionFactory({
      agentDir: join(world.paths.userData, "agent"),
      // The crew's own bash shadows Pi's, as homeSessionFactories wires it.
      runBash: async () => ({ kind: "done", exitCode: 0, output: "" }) as never,
    });
    const before = router.seen.length;
    const session = await factory.open({
      machine: "local",
      owner: "mixed-strict-crew",
      cwd: world.paths.userData,
      binding: { backend: "pi", accountId: account.id, runtime },
      model: { provider: account.providerId, id: MODEL },
      thinking: { level: "high" },
      instructions: { base: "Synthetic session instruction" },
      builtins: "coding",
      tools: [
        boundTool({
          name: "session_echo",
          label: "Synthetic echo",
          description: "Echo a synthetic value in memory",
          parameters: Type.Object({ text: Type.String() }),
          run: ({ text }) => ({ text }),
        }),
      ],
      shape: { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
    } as never);
    const failed: SessionEvent[] = [];
    session.subscribe((event) => {
      if (event.type === "turn_failed") failed.push(event);
    });
    await session.prompt("Synthetic tool work");
    session.dispose();
    await session.closed();
    return { failed, turn: router.seen.slice(before) };
  } finally {
    await router.close();
  }
}

describe("#2077: a profile's strict tools never reach a custom address", () => {
  it("finishes a crew turn on Chat with the OpenRouter profile Save picks", async () => {
    const profile = customExactProfile(customCapabilityProfiles(), "openai-completions", MODEL);
    expect(profile).toBe("openrouter/deepseek/deepseek-v4.1-flash");
    const { failed, turn } = await saveThenCrewTurn("openai-completions", profile ?? "");
    expect(failed).toEqual([]);
    const tools = turn.flatMap((request) => request.tools);
    expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(["read", "edit", "grep"]));
    expect(tools.filter(({ strict }) => strict !== "absent")).toEqual([]);
  }, 60_000);

  it("finishes a crew turn on Responses with a profile that states strict mode", async () => {
    const profile = customCapabilityProfiles().find(
      ({ id, protocol }) =>
        protocol === "openai-responses" &&
        (customCapabilities(protocol, id).compat as { supportsStrictMode?: boolean })
          .supportsStrictMode === true,
    )?.id;
    expect(
      profile,
      "the bundled catalog has a Responses profile stating strict mode",
    ).toBeDefined();
    const { failed, turn } = await saveThenCrewTurn("openai-responses", profile ?? "");
    expect(failed).toEqual([]);
    const tools = turn.flatMap((request) => request.tools);
    expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(["read", "edit", "grep"]));
    expect(tools.filter(({ strict }) => strict !== "absent")).toEqual([]);
  }, 60_000);

  it("turns strict mode off for every Chat and Responses profile in the bundled catalog", () => {
    const protocols: CustomApiProtocol[] = ["openai-completions", "openai-responses"];
    const leaking = customCapabilityProfiles()
      .filter(({ protocol }) => protocols.includes(protocol))
      .filter(({ id, protocol }) => {
        const model = customPiModel({
          protocol,
          model: MODEL,
          limits: { context: 131_072, output: 16_384 },
          capabilities: customCapabilities(protocol, id),
        });
        return (model.compat as { supportsStrictMode?: boolean }).supportsStrictMode !== false;
      });
    expect(leaking).toEqual([]);
  });
});
