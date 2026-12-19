import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AcpToolServer } from "../antigravity/acpToolServer";
import { agyFieldGuide } from "../antigravity/toolBudget";
import { createEmitCardTool } from "../pi/cardTool";
import { piToolOf } from "../pi/toolSpec";
import { boundTool, stringEnum, zodParameter } from "../session/tools";
import { claudeToolServer } from "./claudeTaskTools";

/**
 * INF-9094 part p2-schema-translator: schema refusals on all three runtime
 * boundaries (Claude MCP server, Pi prepareArguments, Antigravity
 * AcpToolServer) and uncaught ZodErrors inside any bound tool's run go
 * through `zodRefusal` rather than raw SDK/validator output.
 */
describe("runtime tool validation boundaries (Claude, Pi, Antigravity)", () => {
  const actionUnion = Type.Union([
    Type.Object({ kind: Type.Literal("open"), target: Type.String({ minLength: 1 }) }),
    Type.Object({ kind: Type.Literal("close"), reason: Type.String({ minLength: 1 }) }),
  ]);
  const demoTool = boundTool({
    name: "demo_tool",
    label: "Demo",
    description: "Demo tool",
    parameters: Type.Object({
      id: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }),
      mode: stringEnum(["plan", "run"]),
      action: actionUnion,
      parts: Type.Array(
        Type.Object({
          goal: Type.String({ minLength: 1, maxLength: 20 }),
        }),
      ),
      payload: Type.Optional(zodParameter(z.object({ label: z.string().min(1) }))),
    }),
    run: () => ({ text: "ok" }),
  });

  const badArgs = {
    id: "Bad_ID",
    mode: "bogus",
    action: { kind: "other" },
    parts: [{ goal: "x".repeat(25) }, { goal: "y".repeat(30) }],
  };

  function expectTranslatedRefusal(text: string) {
    expect(text).not.toContain("Input validation error");
    expect(text).not.toContain("Invalid discriminator value");
    expect(text).not.toContain("Received arguments:");
    expect(text).toContain("demo_tool refused:");
    expect(text).toContain('id is "Bad_ID"');
    expect(text).toContain('mode is "bogus"; use one of: "plan", "run".');
    expect(text).toContain('action.kind is "other"; use one of: "open", "close".');
    expect(text).toContain("parts[0].goal (25 chars) and parts[1].goal (30 chars)");
    expect(text).toContain("at most 20 characters pass.");
  }

  it("translates MCP input validation failures on the Claude seat", async () => {
    const server = claudeToolServer([demoTool]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const result = await client.callTool({ name: "demo_tool", arguments: badArgs });
      expect(result.isError).toBe(true);
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expectTranslatedRefusal(text);
    } finally {
      await client.close();
      await server.instance.close();
    }
  });

  it("translates argument failures in Pi's prepareArguments after Pi's coercing check", () => {
    const pi = piToolOf(demoTool);
    expect(pi.prepareArguments).toBeTypeOf("function");
    let thrown = "";
    try {
      // Optional `payload: null` is dropped by Pi coercion and must not appear as a fault.
      pi.prepareArguments?.({ ...badArgs, payload: null });
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }
    expectTranslatedRefusal(thrown);
    expect(thrown).not.toContain("payload");

    // Empty `{}` passes through untouched so Pi's own unreadable-JSON error runs.
    expect(pi.prepareArguments?.({})).toEqual({});

    // Calls Pi's coercing check accepts (optional null, numeric string, single item) still pass.
    const coercible = piToolOf(
      boundTool({
        name: "coercible",
        label: "Coercible",
        description: "Test Pi coercion",
        parameters: Type.Object({
          text: Type.String(),
          count: Type.Optional(Type.Number()),
          tags: Type.Optional(Type.Array(Type.String())),
          plan: Type.Optional(Type.Array(Type.Object({ label: Type.String() }))),
        }),
        run: () => ({ text: "ok" }),
      }),
    );
    expect(
      coercible.prepareArguments?.({
        text: "working",
        count: "42",
        tags: "solo",
        plan: null,
      }),
    ).toEqual({ text: "working", count: 42, tags: ["solo"] });
  });

  it("translates argument failures on the Antigravity AcpToolServer without JSON pointers or truncation", async () => {
    const server = new AcpToolServer([demoTool]);
    const result = await server.call("demo_tool", badArgs);
    expect(result.isError).toBe(true);
    const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
    expectTranslatedRefusal(text);
    expect(text).not.toContain("/parts/");
  });

  it("refuses unknown keys inside closed objects (additionalProperties: false) on all three seats", async () => {
    const closedTool = boundTool({
      name: "closed_tool",
      label: "Closed",
      description: "Closed nested object",
      parameters: Type.Object({
        placement_requirements: Type.Object(
          {
            os: Type.Optional(stringEnum(["mac", "linux"])),
          },
          { additionalProperties: false },
        ),
      }),
      run: () => ({ text: "ok" }),
    });
    const args = { placement_requirements: { os: "mac", bogus: true } };
    const expected =
      "closed_tool refused: placement_requirements has unrecognized field bogus; remove it.";

    // Pi boundary
    const pi = piToolOf(closedTool);
    expect(() => pi.prepareArguments?.(args)).toThrow(expected);

    // Antigravity boundary
    const agy = new AcpToolServer([closedTool]);
    const agyResult = await agy.call("closed_tool", args);
    expect(agyResult.isError).toBe(true);
    expect((agyResult.content as { type: string; text: string }[])[0]?.text).toBe(expected);

    // Claude boundary
    const server = claudeToolServer([closedTool]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const claudeResult = await client.callTool({ name: "closed_tool", arguments: args });
      expect(claudeResult.isError).toBe(true);
      expect((claudeResult.content as { type: string; text: string }[])[0]?.text).toBe(expected);
    } finally {
      await client.close();
      await server.instance.close();
    }
  });

  it("translates uncaught ZodErrors inside boundTool without reading the wrong root object", async () => {
    const innerSchema = z.object({
      observations: z.array(z.string()),
      count: z.number().int().min(1).max(5),
    });
    const throwingTool = boundTool({
      name: "inner_parse",
      label: "Inner parse",
      description: "Parses an inner sub-object without calling parseWithZodRefusal",
      parameters: Type.Object({
        nested: Type.Unsafe<Record<string, unknown>>({ type: "object" }),
      }),
      run: (params) => {
        innerSchema.parse(params.nested);
        return { text: "ok" };
      },
    });

    const pi = piToolOf(throwingTool);
    await expect(
      pi.execute(
        "call-1",
        { nested: { observations: "x", count: 9 } },
        undefined,
        undefined,
        undefined as never,
      ),
    ).rejects.toThrow("observations must be a list. count is too large; at most 5 pass.");

    const server = claudeToolServer([throwingTool]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({
        name: "inner_parse",
        arguments: { nested: { observations: "x", count: 9 } },
      });
      expect(result.isError).toBe(true);
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(text).toBe("observations must be a list. count is too large; at most 5 pass.");
      expect(text).not.toContain("is required");
    } finally {
      await client.close();
      await server.instance.close();
    }
  });

  // Issue #880: a first mate answering a message typed outside any card put
  // the message's id in answers_message and repeated the call; the refusal
  // must say what the field takes and that it can be left out, so the next
  // call passes.
  it("refuses an answers_message that is a message id with what it takes, and the call without it shows the card, on all three seats", async () => {
    const onCard = vi.fn(() => "card-fm-meter");
    const emitCard = createEmitCardTool(onCard, undefined, { role: "firstmate" });
    const card = { title: "What changed in the meter", body: "<p>The meter reads tokens.</p>" };
    const withId = { ...card, answers_message: "cd2762b0" };
    const expected =
      "emit_card refused: answers_message is text (8 characters), and a number passes. answers_message takes only the number of the captain's line it answers, as a wake or the card's thread gives it, such as 5897, never a message's id. A message with no such number, such as one typed outside any card, takes none: leave answers_message out. Nothing was shown.";

    // Pi boundary
    const pi = piToolOf(emitCard);
    expect(() => pi.prepareArguments?.(withId)).toThrow(expected);
    expect(onCard).not.toHaveBeenCalled();
    await pi.execute(
      "call-1",
      pi.prepareArguments?.(card) as never,
      undefined,
      undefined,
      undefined as never,
    );
    expect(onCard).toHaveBeenCalledTimes(1);

    // Antigravity boundary
    const agy = new AcpToolServer([emitCard]);
    const refusedOnAgy = await agy.call("emit_card", withId);
    expect(refusedOnAgy.isError).toBe(true);
    expect((refusedOnAgy.content as { type: string; text: string }[])[0]?.text).toBe(expected);
    expect(onCard).toHaveBeenCalledTimes(1);
    expect((await agy.call("emit_card", card)).isError).toBeFalsy();
    expect(onCard).toHaveBeenCalledTimes(2);

    // Claude boundary
    const server = claudeToolServer([emitCard]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const refused = await client.callTool({ name: "emit_card", arguments: withId });
      expect(refused.isError).toBe(true);
      expect((refused.content as { type: string; text: string }[])[0]?.text).toBe(expected);
      expect(onCard).toHaveBeenCalledTimes(2);
      expect((await client.callTool({ name: "emit_card", arguments: card })).isError).toBeFalsy();
      expect(onCard).toHaveBeenCalledTimes(3);

      // A message's number still passes, and a refusal of another field says nothing of it.
      const numbered = await client.callTool({
        name: "emit_card",
        arguments: { ...card, answers_message: 5897 },
      });
      expect(numbered.isError).toBeFalsy();
      expect(onCard).toHaveBeenLastCalledWith(expect.objectContaining({ answersMessage: 5897 }));
      const otherField = await client.callTool({
        name: "emit_card",
        arguments: { ...card, width: "huge" },
      });
      expect(otherField.isError).toBe(true);
      const otherText = (otherField.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(otherText).toContain("width");
      expect(otherText).not.toContain("answers_message");
    } finally {
      await client.close();
      await server.instance.close();
    }
  });

  // Issue #880: the message id the first mate wrote was unquoted, so the model
  // client refused the whole call as unreadable before the refusal above could
  // run; what the field takes must reach the first mate before it writes the call.
  it("serves the first mate what answers_message takes before any call, on all three seats", async () => {
    const emitCard = createEmitCardTool(() => "card-fm-meter", undefined, { role: "firstmate" });
    const expected =
      "The captain's line number it answers, as a wake or the card's thread gives it, such as 5897; a message's id goes in ask_id. A message typed outside any card has none: leave this out.";
    type Served = { properties?: Record<string, { description?: string }> };

    // Pi boundary
    const pi = piToolOf(emitCard);
    expect((pi.parameters as Served).properties?.answers_message?.description).toBe(expected);

    // Antigravity boundary: its served schemas are bare, and its field guide carries each field's words.
    expect(agyFieldGuide([emitCard]).split("\n")).toContain(`- answers_message: ${expected}`);

    // Claude boundary
    const server = claudeToolServer([emitCard]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      const served = tools.find((tool) => tool.name === "emit_card")?.inputSchema as Served;
      expect(served.properties?.answers_message?.description).toBe(expected);
    } finally {
      await client.close();
      await server.instance.close();
    }
  });
});
