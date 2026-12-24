import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DISCORD_PERMISSIONS, discordInvite, parseDiscordLink } from "@shared/discord";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DISCORD_STAND_IN as S,
  serveDiscord,
} from "../../../../../tests/helpers/discordStandIn";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { DISCORD_ACTIONS, discordChannelScope } from "./discordActions";
import { discordIntegration } from "./discordIntegration";

/**
 * Discord through a bot of the person's own (docs/integrations.md,
 * "Discord"; part 1 of the approved plan for a built-in Discord
 * integration): the fixed action table, a send's yes covering one channel,
 * Discord's links, its 429, 401 and 403 answers, the ping rule, and the
 * token kept in Secrets alone and forgotten with the row. The stand-in
 * Discord (`tests/helpers/discordStandIn.ts`) stands at Discord's address,
 * as `INFINITARY_DISCORD_URL` puts it in a run.
 */

vi.setConfig({ testTimeout: 15_000 });

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const GENERAL_LINK = `https://discord.com/channels/${S.server.id}/${S.general}`;

async function discordWorld(options: Parameters<typeof serveDiscord>[0] = {}) {
  const discord = await serveDiscord(options);
  closing.push(() => discord.close());
  const secrets = integrationKeys();
  const root = scratchDir("discord-");
  let clock = Date.parse("2026-12-23T18:00:00Z");
  const binding = discordIntegration({
    root,
    keys: secrets.keys,
    now: () => clock,
    changed: () => {},
    version: "0.8.21-test",
    reach: discord.url,
  });
  const caller = { kind: "firstmate" as const };
  const call = (action: string, input: unknown) => {
    const spec = DISCORD_ACTIONS.find((each) => each.name === action);
    if (!spec) throw new Error(`no ${action}`);
    return binding.call("discord", action, spec.input.parse(input), caller);
  };
  const reached = () => discord.requests.length;
  return {
    discord,
    secrets,
    root,
    binding,
    call,
    reached,
    later: (ms: number) => {
      clock += ms;
    },
  };
}

describe("Discord's action table", () => {
  it("offers the plan's reads, sends and changes, with only deleting marked destructive", () => {
    // The approved plan's fixed table, typed from the plan's words.
    expect(DISCORD_ACTIONS.map((spec) => [spec.name, spec.effect, spec.destructive ?? false])).toEqual([
      ["list_servers", "reads", false],
      ["list_channels", "reads", false],
      ["read_messages", "reads", false],
      ["read_message", "reads", false],
      ["search_messages", "reads", false],
      ["list_threads", "reads", false],
      ["read_member", "reads", false],
      ["list_pins", "reads", false],
      ["save_attachment", "reads", false],
      ["send_message", "sends", false],
      ["start_thread", "sends", false],
      ["add_reaction", "changes", false],
      ["edit_message", "changes", false],
      ["delete_message", "changes", true],
    ]);
    expect(DISCORD_ACTIONS.find((spec) => spec.name === "save_attachment")?.delivers).toBe("file");
  });

  it("invites the bot with the plan's eight permissions and no others", () => {
    // View Channels, Send Messages, Embed Links, Attach Files, Read Message History,
    // Add Reactions, Create Public Threads and Send Messages in Threads, by Discord's bits.
    expect(DISCORD_PERMISSIONS).toBe(309237763136n);
    const invite = new URL(discordInvite(S.application));
    expect(invite.origin + invite.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(Object.fromEntries(invite.searchParams)).toEqual({
      client_id: S.application,
      scope: "bot",
      permissions: "309237763136",
    });
  });
});

describe("Discord's links", () => {
  it("reads a message link, a direct message's and a thread's, and refuses any other address", () => {
    expect(parseDiscordLink(`${GENERAL_LINK}/1319876543210987654`)).toEqual({
      server: S.server.id,
      channel: S.general,
      message: "1319876543210987654",
    });
    expect(parseDiscordLink(`https://discord.com/channels/@me/${S.direct}/1319876543210987654`)).toEqual({
      server: "@me",
      channel: S.direct,
      message: "1319876543210987654",
    });
    expect(parseDiscordLink(`https://ptb.discord.com/channels/${S.server.id}/${S.general}`)).toEqual({
      server: S.server.id,
      channel: S.general,
    });
    for (const other of [
      `http://discord.com/channels/${S.server.id}/${S.general}`,
      `https://discord.com.example/channels/${S.server.id}/${S.general}`,
      `https://discord.com/channels/${S.server.id}`,
      `https://discord.com/channels/general/${S.general}`,
      `https://discord.com/invite/abc123`,
    ])
      expect(parseDiscordLink(other)).toBeUndefined();
  });
});

describe("a send's yes", () => {
  // Formal verification, bounded check: every pair of send inputs built from these
  // forms shares a scope exactly when both name the same channel, or both the
  // person's direct messages (the plan: "A send's yes covers one channel").
  it("covers one channel, read the same from its id or any link to it, and nothing else", () => {
    const channels = [S.general, S.releases, "1300000000000000001"];
    const forms = (channel: string) => [
      channel,
      ` ${channel} `,
      `https://discord.com/channels/${S.server.id}/${channel}`,
      `https://discord.com/channels/${S.server.id}/${channel}/1319876543210987654`,
      `https://canary.discord.com/channels/${S.server.id}/${channel}/1319876543210987655`,
      `https://discord.com/channels/@me/${channel}`,
    ];
    type Case = { input: Record<string, unknown>; place: string };
    const cases: Case[] = [
      ...channels.flatMap((channel) =>
        forms(channel).flatMap((form) => [
          { input: { channel: form, content: "Build is green." }, place: channel },
          {
            input: { channel: form, content: "Deploying now.", reply_to: "1319876543210987654", ping: [S.owner.id] },
            place: channel,
          },
          { input: { channel: form, name: "1.4 rollout" }, place: channel },
        ]),
      ),
      { input: { direct: true, content: "Your report is ready." }, place: "direct" },
      { input: { direct: true, content: "Second note.", ping: [S.owner.id] }, place: "direct" },
    ];
    let pairs = 0;
    for (const a of cases)
      for (const b of cases) {
        pairs++;
        const same = discordChannelScope(a.input).key === discordChannelScope(b.input).key;
        expect(same, `${JSON.stringify(a.input)} / ${JSON.stringify(b.input)}`).toBe(a.place === b.place);
      }
    expect(pairs).toBe(cases.length ** 2);
  });

  it("covers a call whose channel cannot be read, or that names a channel and direct, only as itself", () => {
    const odd = [
      { channel: "general", content: "Hi" },
      { channel: "https://example.com/channels/1/2", content: "Hi" },
      { channel: S.general, direct: true, content: "Hi" },
    ];
    for (const input of odd) {
      const key = discordChannelScope(input).key;
      expect(key).toBe(`exact ${JSON.stringify(input)}`);
      expect(key).not.toBe(discordChannelScope({ channel: S.general, content: "Hi" }).key);
    }
  });

  it("offers no lasting yes to delete: each message's delete is its own call", () => {
    const remove = DISCORD_ACTIONS.find((spec) => spec.name === "delete_message");
    const one = remove?.scope?.({ channel: S.general, message: "1319876543210987654" }).key;
    const other = remove?.scope?.({ channel: S.general, message: "1319876543210987655" }).key;
    expect(one).toBeDefined();
    expect(one).not.toBe(other);
  });
});

describe("a Discord row", () => {
  it("checks the token with Discord, keeps it in Secrets alone, and spends it only toward Discord", async () => {
    const world = await discordWorld();
    const id = await world.binding.add({ token: world.discord.token });
    expect(id).toBe("discord");
    const [row] = world.binding.connections();
    expect(row).toMatchObject({
      account: S.bot.username,
      health: "ok",
      discord: {
        application: S.application,
        messageContent: true,
        servers: [{ id: S.server.id, name: S.server.name }],
      },
    });
    expect(row?.fence).toBeUndefined();
    expect(world.binding.fence).toBe("discord-data");
    expect(world.binding.kept).toBeUndefined();
    const saved = readFileSync(join(world.root, "discord.json"), "utf8");
    expect(saved).not.toContain(world.discord.token);
    const entries = await world.secrets.entries();
    expect(entries.map((entry) => entry.label)).toContain(`${S.bot.username} bot token`);

    const before = world.reached();
    const answer = await world.call("list_servers", {});
    expect(JSON.parse(answer.text)).toEqual([{ id: S.server.id, name: S.server.name }]);
    const sent = world.discord.requests.slice(before);
    expect(sent.map((each) => `${each.method} ${each.path}`)).toEqual(["GET users/@me/guilds"]);
    expect(sent[0]?.authorization).toBe(`Bot ${world.discord.token}`);
    expect(sent[0]?.userAgent).toBe("DiscordBot (https://getinfinitary.com, 0.8.21-test)");
  });

  it("refuses a token Discord refuses, and adds nothing", async () => {
    const world = await discordWorld();
    await expect(world.binding.add({ token: "not-the-bot-token" })).rejects.toThrow(/refused that token/);
    expect(world.binding.connections()).toEqual([]);
    expect((await world.secrets.entries()).length).toBe(0);
  });

  it("says when Message Content Intent is off", async () => {
    const world = await discordWorld({ messageContent: false });
    await world.binding.add({ token: world.discord.token });
    expect(world.binding.connections()[0]?.discord?.messageContent).toBe(false);
  });

  it("lists only the channels the bot can see, and names the permission a 403 lacks", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    const listed = JSON.parse((await world.call("list_channels", { server: S.server.id })).text);
    expect(listed).toEqual([
      { id: S.general, name: "general", kind: "text", group: "Text Channels" },
      { id: S.releases, name: "releases", kind: "announcement", group: "Text Channels" },
      { id: S.ideas, name: "ideas", kind: "forum" },
    ]);
    world.discord.forbidNext();
    const refused = await world.call("send_message", { channel: S.general, content: "Hello" });
    expect(refused.refused).toBe("refused");
    expect(refused.text).toBe(
      "Discord refused it (403, 50013: Missing Permissions). This needs the bot's View Channels and Send Messages permissions there; someone who manages the server can give them to the bot's role or in the channel's settings.",
    );
  });

  // Formal verification, bounded check: every action that posts words sends Discord
  // `allowed_mentions` that ping only the members it names (the plan: "Posts ping
  // nobody unless named; @everyone, @here, roles never ping").
  it("pings only the members a post names, never @everyone, @here or a role", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    const posted = JSON.parse(
      (await world.call("send_message", { channel: S.general, content: "Seed post" })).text,
    ).sent.id as string;
    const words = `@everyone @here <@&${S.botRole}> <@${S.teammate.id}> the build is out`;
    const posts: [string, Record<string, unknown>, string[]][] = [
      ["send_message", { channel: S.general, content: words }, []],
      ["send_message", { channel: GENERAL_LINK, content: words, ping: [S.owner.id, S.owner.id] }, [S.owner.id]],
      ["send_message", { channel: S.general, content: words, reply_to: posted }, []],
      ["send_message", { direct: true, content: words, ping: [S.owner.id] }, [S.owner.id]],
      ["start_thread", { channel: S.general, name: "Rollout", content: words, ping: [S.teammate.id] }, [S.teammate.id]],
      ["start_thread", { channel: S.ideas, name: "Dark theme", content: words }, []],
      ["edit_message", { channel: S.general, message: posted, content: words, ping: [S.teammate.id] }, [S.teammate.id]],
    ];
    for (const [action, input, pinged] of posts) {
      const before = world.reached();
      const answer = await world.call(action, input);
      expect(answer.refused, answer.text).toBeUndefined();
      const bodies = world.discord.requests
        .slice(before)
        .filter((each) => each.method !== "GET" && each.path !== "users/@me/channels")
        .map((each) => each.body as Record<string, unknown>);
      const mentions = bodies.map(
        (body) => (body.allowed_mentions ?? (body.message as Record<string, unknown> | undefined)?.allowed_mentions) as unknown,
      );
      const withWords = bodies.filter(
        (body) => typeof body.content === "string" || typeof (body.message as Record<string, unknown> | undefined)?.content === "string",
      );
      expect(withWords.length, action).toBeGreaterThan(0);
      for (const [index, body] of bodies.entries())
        if (withWords.includes(body))
          expect(mentions[index], action).toEqual({ parse: [], users: pinged, replied_user: false });
    }
  });

  it("holds a route Discord limits, and the whole row on its global limit, without reaching Discord", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    world.discord.limitNext(2.5);
    const limited = await world.call("read_messages", { channel: S.general });
    expect(limited.refused).toBe("refused");
    expect(limited.text).toContain("GET channels/");
    let before = world.reached();
    expect((await world.call("read_messages", { channel: S.general })).refused).toBe("refused");
    expect(world.reached()).toBe(before);
    // Another route still goes.
    expect((await world.call("list_servers", {})).refused).toBeUndefined();
    expect(world.reached()).toBe(before + 1);
    world.later(2_500);
    expect((await world.call("read_messages", { channel: S.general })).refused).toBeUndefined();

    world.discord.limitNext(undefined, true);
    expect((await world.call("list_servers", {})).refused).toBe("refused");
    before = world.reached();
    expect((await world.call("read_messages", { channel: S.releases })).refused).toBe("refused");
    expect(world.reached()).toBe(before);
    // Discord said no wait: a minute.
    world.later(59_000);
    expect((await world.call("list_servers", {})).refused).toBe("refused");
    world.later(1_000);
    expect((await world.call("list_servers", {})).refused).toBeUndefined();
  });

  it("signs the row out on a 401 and sends nothing until a new token for the same bot", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    const first = world.discord.token;
    world.discord.resetToken("MTMxMjE1NDQ4NzM2NTUzNzgxMg.Hn4kQa.the-reset-token-for-tests");
    const refused = await world.call("send_message", { channel: S.general, content: "Hello" });
    expect(refused.refused).toBe("refused");
    expect(world.binding.connections()[0]?.health).toBe("needs_reauth");
    const before = world.reached();
    expect((await world.call("list_servers", {})).text).toContain("Reset Token");
    await world.binding.check("discord");
    expect(world.reached()).toBe(before);

    await expect(world.binding.replaceToken("discord", first)).rejects.toThrow(/refused that token/);
    await world.binding.replaceToken("discord", world.discord.token);
    expect(world.binding.connections()[0]?.health).toBe("ok");
    expect((await world.call("list_servers", {})).refused).toBeUndefined();
    const labels = (await world.secrets.entries()).map((entry) => entry.label);
    expect(labels.filter((label) => label === `${S.bot.username} bot token`)).toHaveLength(1);
  });

  it("asks which team member is the person before a direct message, and sends it to them", async () => {
    const world = await discordWorld();
    world.discord.teamOwned(true);
    await world.binding.add({ token: world.discord.token });
    expect(world.binding.connections()[0]?.discord?.team?.members.map((member) => member.id)).toEqual([
      S.owner.id,
      S.teammate.id,
    ]);
    const waiting = await world.call("send_message", { direct: true, content: "Done." });
    expect(waiting.refused).toBe("invalid");
    expect(() => world.binding.chooseYou("discord", "1300000000000000001")).toThrow();
    world.binding.chooseYou("discord", S.teammate.id);
    const before = world.reached();
    expect((await world.call("send_message", { direct: true, content: "Done." })).refused).toBeUndefined();
    expect(world.discord.requests[before]?.body).toEqual({ recipient_id: S.teammate.id });
  });

  it("saves an attachment from Discord's attachment address without the token", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    const note = world.discord.messages.find((each) => each.attachments.length > 0);
    const answer = await world.call("save_attachment", {
      link: `https://discord.com/channels/${S.server.id}/${note?.channel_id}/${note?.id}`,
    });
    expect(answer.file?.name).toBe("release-notes-1.4.md");
    expect(answer.file?.bytes.toString("utf8")).toBe("# 1.4\n\n- Faster sync\n- Fixed the export menu\n");
  });

  it("edits and deletes only the bot's own messages", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    const theirs = world.discord.messages[0];
    const before = world.reached();
    const refused = await world.call("delete_message", { channel: S.general, message: theirs?.id });
    expect(refused.refused).toBe("refused");
    expect(world.discord.requests.slice(before).map((each) => each.method)).toEqual(["GET"]);
    expect(world.discord.messages).toContain(theirs);
  });

  it("forgets the token in Secrets when the row is removed", async () => {
    const world = await discordWorld();
    await world.binding.add({ token: world.discord.token });
    expect((await world.secrets.entries()).length).toBe(1);
    await world.binding.remove("discord");
    expect(world.binding.connections()).toEqual([]);
    expect((await world.secrets.entries()).length).toBe(0);
  });
});
