import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A stand-in for Discord's REST API (docs/integrations.md, "Discord"),
 * reached in Discord's place through `INFINITARY_DISCORD_URL`: under
 * `/api/v10/` it answers the requests a Discord row makes, in the shapes
 * Discord's API reference gives, for one bot in one server, and under
 * `/attachments/` it serves an attachment's bytes as Discord's attachment
 * address does, with no token.
 *
 * Every request needs `Authorization: Bot <token>` with the stand-in's
 * token, or it answers 401 as Discord does. A test can make the next
 * request answer as Discord does when it limits a route (429, with
 * `retry_after` and `global`), refuses a permission (403 with Discord's
 * code and words), or no longer takes the token (401).
 */

/** The ids of the stand-in's bot, application, owner, server and channels, Discord snowflakes as Discord gives them. */
export const DISCORD_STAND_IN = {
  bot: { id: "1312154487365537812", username: "Harbor Helper" },
  /** A second bot of the same owner, whose application is its own id, answering to `otherToken`. */
  otherBot: { id: "1312170512839467018", username: "Harbor Notes Bot" },
  application: "1312154487365537812",
  owner: { id: "283751284713783296", username: "sam.rivera", global_name: "Sam Rivera" },
  teammate: { id: "412288114006171659", username: "jo.park", global_name: "Jo Park" },
  server: { id: "1290431622385471548", name: "Harbor Crew" },
  /** The server's @everyone role has the server's id; the bot's own role is added when it joins. */
  botRole: "1312158874124681237",
  general: "1290431623417270345",
  releases: "1290431625753370698",
  /** A channel @everyone may not view and the bot's role is not let into. */
  staff: "1290431628622176308",
  ideas: "1297002481305878540",
  category: "1290431622985384030",
  direct: "1312160020545171490",
} as const;

const S = DISCORD_STAND_IN;
const OTHER_TOKEN = "MTMxMjE3MDUxMjgzOTQ2NzAxOA.Hk2pQw.stand-in-second-bot-token";
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const HISTORY = 1n << 16n;

export type DiscordStandInMessage = {
  id: string;
  channel_id: string;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  content: string;
  timestamp: string;
  edited_timestamp: string | null;
  attachments: { id: string; filename: string; content_type: string; size: number; url: string }[];
  embeds: unknown[];
  mentions: unknown[];
  message_reference?: { message_id: string; channel_id: string; guild_id?: string };
  reactions?: { emoji: { id: string | null; name: string }; count: number }[];
  pinned: boolean;
};

export type DiscordStandInRequest = {
  method: string;
  path: string;
  query: Record<string, string>;
  authorization: string | undefined;
  userAgent: string | undefined;
  body: unknown;
};

type NextAnswer = { status: number; body: unknown; headers?: Record<string, string> };

export type DiscordStandIn = {
  url: string;
  token: string;
  /** The second bot's token (`DISCORD_STAND_IN.otherBot`). */
  otherToken: string;
  /** How many attachment files it has served. */
  attachmentsServed: number;
  requests: DiscordStandInRequest[];
  messages: DiscordStandInMessage[];
  /** Answer the next API request with Discord's 429 for a route's limit, or its global limit. */
  limitNext: (retryAfter: number | undefined, global?: boolean) => void;
  /** Answer the next API request with Discord's 403 for a missing permission. */
  forbidNext: () => void;
  /** The person turned off direct messages from the server's members: the bot's direct message answers 403, as Discord did. */
  closeDirect: () => void;
  /** Discord fails every read of one channel (500), while its messages still post. */
  failChannelReads: () => void;
  /** Discord no longer takes the token, as after Reset Token: every request answers 401. */
  resetToken: (next: string) => void;
  /** Turn Message Content Intent on or off, as the Bot page does. */
  messageContent: (on: boolean) => void;
  /** A Discord team owns the application, with the owner and a teammate as its members. */
  teamOwned: (on: boolean) => void;
  /** The bot joins or leaves the server. */
  inServer: (on: boolean) => void;
  close: () => Promise<void>;
};

/** Discord's snowflake for a time, so message ids sort as their times do. */
function snowflake(at: number, n: number): string {
  return (((BigInt(at) - 1_420_070_400_000n) << 22n) + BigInt(n)).toString();
}

export async function serveDiscord(
  options: { token?: string; messageContent?: boolean; inServer?: boolean } = {},
): Promise<DiscordStandIn> {
  let token = options.token ?? "MTMxMjE1NDQ4NzM2NTUzNzgxMg.GqZ3vX.stand-in-bot-token";
  let content = options.messageContent ?? true;
  let team = false;
  let joined = options.inServer ?? true;
  let directClosed = false;
  let channelReadsFail = false;
  const next: NextAnswer[] = [];
  const requests: DiscordStandInRequest[] = [];
  let counter = 0;
  let served = 0;
  const start = Date.parse("2026-12-20T17:00:00Z");
  const sam = { id: S.owner.id, username: S.owner.username, global_name: S.owner.global_name };
  const jo = {
    id: S.teammate.id,
    username: S.teammate.username,
    global_name: S.teammate.global_name,
  };
  const bot = { id: S.bot.id, username: S.bot.username, global_name: null, bot: true };
  let url = "";
  const message = (
    channel: string,
    author: DiscordStandInMessage["author"],
    words: string,
    minutes: number,
    extra: Partial<DiscordStandInMessage> = {},
  ): DiscordStandInMessage => ({
    id: snowflake(start + minutes * 60_000, counter++),
    channel_id: channel,
    author,
    content: words,
    timestamp: new Date(start + minutes * 60_000).toISOString(),
    edited_timestamp: null,
    attachments: [],
    embeds: [],
    mentions: [],
    pinned: false,
    ...extra,
  });
  const messages: DiscordStandInMessage[] = [
    message(S.general, sam, "Morning all - the 1.4 build is on the staging box.", 0),
    message(S.general, jo, "Thanks, I'll run the checklist after lunch.", 4),
    message(S.general, sam, "Here are the notes from yesterday's call.", 9, { pinned: true }),
    message(S.releases, sam, "Release notes draft for 1.4 attached.", 12),
    message(S.staff, sam, "Staff only: budget review on Friday.", 15),
    message(S.ideas, jo, "Idea: a dark theme for the status page.", 20),
  ];
  const withFile = messages[3];
  if (withFile)
    withFile.attachments = [
      {
        id: "1319876543210987654",
        filename: "release-notes-1.4.md",
        content_type: "text/markdown; charset=utf-8",
        size: 46,
        url: "",
      },
    ];
  const attachmentBytes = Buffer.from("# 1.4\n\n- Faster sync\n- Fixed the export menu\n", "utf8");
  const threads: Record<string, unknown>[] = [];

  const roles = () => [
    { id: S.server.id, name: "@everyone", permissions: String(VIEW | SEND | HISTORY) },
    { id: S.botRole, name: S.bot.username, permissions: "309237763136", managed: true },
  ];
  // Discord names a channel's server in the channel, never in its messages.
  const channels = () =>
    [
      { id: S.category, type: 4, name: "Text Channels", position: 0, permission_overwrites: [] },
      {
        id: S.general,
        type: 0,
        name: "general",
        parent_id: S.category,
        position: 1,
        permission_overwrites: [],
      },
      {
        id: S.releases,
        type: 5,
        name: "releases",
        parent_id: S.category,
        position: 2,
        permission_overwrites: [],
      },
      {
        id: S.staff,
        type: 0,
        name: "staff",
        parent_id: S.category,
        position: 3,
        permission_overwrites: [
          { id: S.server.id, type: 0, allow: "0", deny: String(VIEW) },
          { id: S.owner.id, type: 1, allow: String(VIEW), deny: "0" },
        ],
      },
      { id: S.ideas, type: 15, name: "ideas", position: 4, permission_overwrites: [] },
    ].map((each) => ({ ...each, guild_id: S.server.id }));
  const channel = (id: string) =>
    id === S.direct
      ? { id, type: 1, recipients: [sam] }
      : (channels().find((each) => each.id === id) ?? threads.find((each) => each.id === id));
  const linkFor = (each: DiscordStandInMessage): DiscordStandInMessage => ({
    ...each,
    ...(content || each.author.id === S.bot.id ? {} : { content: "" }),
    attachments: each.attachments.map((file) => ({
      ...file,
      url: file.url || `${url}/attachments/${each.channel_id}/${file.id}/${file.filename}`,
    })),
  });

  const api = (
    method: string,
    path: string,
    query: URLSearchParams,
    body: Record<string, unknown>,
    other: boolean,
  ): { status: number; body: unknown } => {
    const parts = path.split("/");
    const notFound = { status: 404, body: { message: "Unknown Channel", code: 10003 } };
    if (method === "GET" && path === "users/@me")
      return { status: 200, body: other ? { ...bot, ...S.otherBot } : bot };
    if (method === "GET" && path === "applications/@me")
      return {
        status: 200,
        body: {
          id: other ? S.otherBot.id : S.application,
          name: other ? S.otherBot.username : S.bot.username,
          bot_public: false,
          flags: content ? 1 << 19 : 0,
          owner: team ? { id: "1312161001234567890", username: "team1312161001234567890" } : sam,
          ...(team
            ? {
                team: {
                  id: "1312161001234567890",
                  name: "Harbor",
                  owner_user_id: S.owner.id,
                  members: [
                    {
                      membership_state: 2,
                      team_id: "1312161001234567890",
                      user: sam,
                      role: "admin",
                    },
                    {
                      membership_state: 2,
                      team_id: "1312161001234567890",
                      user: jo,
                      role: "developer",
                    },
                  ],
                },
              }
            : {}),
        },
      };
    if (method === "GET" && path === "users/@me/guilds")
      return {
        status: 200,
        body: joined ? [{ id: S.server.id, name: S.server.name, icon: null, owner: false }] : [],
      };
    if (method === "POST" && path === "users/@me/channels") {
      if (body.recipient_id !== S.owner.id && body.recipient_id !== S.teammate.id)
        return { status: 400, body: { message: "Invalid Recipient(s)", code: 50033 } };
      return { status: 200, body: { id: S.direct, type: 1, recipients: [sam] } };
    }
    if (parts[0] === "guilds") {
      if (parts[1] !== S.server.id || !joined)
        return { status: 404, body: { message: "Unknown Guild", code: 10004 } };
      const rest = parts.slice(2).join("/");
      if (method === "GET" && rest === "")
        return {
          status: 200,
          body: { id: S.server.id, name: S.server.name, owner_id: S.owner.id, roles: roles() },
        };
      if (method === "GET" && rest === "channels") return { status: 200, body: channels() };
      if (method === "GET" && parts[2] === "members") {
        const who = parts[3];
        const user =
          who === S.bot.id
            ? bot
            : who === S.owner.id
              ? sam
              : who === S.teammate.id
                ? jo
                : undefined;
        if (!user) return { status: 404, body: { message: "Unknown Member", code: 10007 } };
        return {
          status: 200,
          body: {
            user,
            nick: who === S.owner.id ? "Sam (ops)" : null,
            roles: who === S.bot.id ? [S.botRole] : [],
            joined_at: "2024-10-01T16:20:00.000000+00:00",
          },
        };
      }
      if (method === "GET" && rest === "threads/active")
        return {
          status: 200,
          body: {
            threads: threads.filter((each) => !asRecord(each.thread_metadata).archived),
            members: [],
          },
        };
      if (method === "GET" && rest === "messages/search") {
        const words = query.get("content")?.toLowerCase();
        const found = messages
          .filter((each) => each.channel_id !== S.staff)
          .filter((each) => !words || each.content.toLowerCase().includes(words))
          .filter((each) => !query.get("author_id") || each.author.id === query.get("author_id"))
          .filter((each) => !query.get("channel_id") || each.channel_id === query.get("channel_id"))
          .reverse();
        return {
          status: 200,
          body: {
            total_results: found.length,
            messages: found.map((each) => [linkFor(each)]),
            threads: [],
            members: [],
          },
        };
      }
      return notFound;
    }
    if (parts[0] === "channels") {
      const id = parts[1] ?? "";
      const found = channel(id);
      if (!found) return notFound;
      if (id === S.staff) return { status: 403, body: { message: "Missing Access", code: 50001 } };
      const rest = parts.slice(2);
      if (method === "GET" && rest.length === 0)
        return channelReadsFail
          ? { status: 500, body: { message: "500: Internal Server Error", code: 0 } }
          : { status: 200, body: found };
      if (rest[0] === "messages" && rest.length === 1) {
        if (method === "GET") {
          const limit = Number(query.get("limit") ?? 50);
          const before = query.get("before");
          const after = query.get("after");
          const inChannel = messages
            .filter((each) => each.channel_id === id)
            .filter((each) => !before || BigInt(each.id) < BigInt(before))
            .filter((each) => !after || BigInt(each.id) > BigInt(after))
            .reverse()
            .slice(0, limit);
          return { status: 200, body: inChannel.map(linkFor) };
        }
        if (method === "POST") {
          if (id === S.direct && directClosed)
            return {
              status: 403,
              body: {
                message: "Cannot send messages to this user due to having no mutual guilds",
                code: 50278,
              },
            };
          const words = typeof body.content === "string" ? body.content : "";
          if (words.length > 2000)
            return { status: 400, body: { message: "Invalid Form Body", code: 50035 } };
          const reference = asRecord(body.message_reference);
          const made = message(id, bot, words, 30 + counter, {
            ...(reference.message_id
              ? {
                  message_reference: {
                    message_id: String(reference.message_id),
                    channel_id: id,
                    guild_id: S.server.id,
                  },
                }
              : {}),
          });
          messages.push(made);
          return { status: 200, body: linkFor(made) };
        }
      }
      if (rest[0] === "messages" && rest[1] === "pins" && method === "GET")
        return {
          status: 200,
          body: {
            items: messages
              .filter((each) => each.channel_id === id && each.pinned)
              .map((each) => ({ pinned_at: each.timestamp, message: linkFor(each) })),
            has_more: false,
          },
        };
      if (rest[0] === "messages" && rest[1]) {
        const at = messages.findIndex((each) => each.channel_id === id && each.id === rest[1]);
        if (at < 0) return { status: 404, body: { message: "Unknown Message", code: 10008 } };
        const found = messages[at] as DiscordStandInMessage;
        if (rest.length === 2 && method === "GET") return { status: 200, body: linkFor(found) };
        if (rest.length === 2 && method === "PATCH") {
          if (found.author.id !== S.bot.id)
            return {
              status: 403,
              body: { message: "Cannot edit a message authored by another user", code: 50005 },
            };
          found.content = String(body.content ?? found.content);
          found.edited_timestamp = new Date(start + 3_600_000).toISOString();
          return { status: 200, body: linkFor(found) };
        }
        if (rest.length === 2 && method === "DELETE") {
          messages.splice(at, 1);
          return { status: 204, body: null };
        }
        if (rest[2] === "reactions" && method === "PUT") {
          const emoji = decodeURIComponent(rest[3] ?? "");
          found.reactions = [
            ...(found.reactions ?? []),
            { emoji: { id: null, name: emoji }, count: 1 },
          ];
          return { status: 204, body: null };
        }
        if (rest[2] === "threads" && method === "POST") {
          const thread = newThread(id, String(body.name ?? ""), found.id);
          return { status: 201, body: thread };
        }
      }
      if (rest[0] === "threads" && method === "POST") {
        const thread = newThread(id, String(body.name ?? ""));
        const first = asRecord(body.message);
        if (typeof first.content === "string")
          messages.push(message(String(thread.id), bot, first.content, 40 + counter));
        return { status: 201, body: thread };
      }
      if (rest.join("/") === "threads/archived/public" && method === "GET")
        return { status: 200, body: { threads: [], members: [], has_more: false } };
    }
    return notFound;
  };
  const newThread = (parent: string, name: string, from?: string) => {
    const thread = {
      id: from ?? snowflake(start + 50 * 60_000, counter++),
      guild_id: S.server.id,
      parent_id: parent,
      type: 11,
      name,
      message_count: 0,
      thread_metadata: { archived: false, archive_timestamp: new Date(start).toISOString() },
    };
    threads.push(thread);
    return thread;
  };

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const address = new URL(request.url ?? "/", "http://stand-in");
      const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, {
          ...(body === null ? {} : { "content-type": "application/json" }),
          ...headers,
        });
        response.end(body === null ? undefined : JSON.stringify(body));
      };
      if (address.pathname.startsWith("/attachments/")) {
        const file = messages
          .flatMap((each) => each.attachments)
          .find((each) => address.pathname.includes(`/${each.id}/`));
        if (!file) return answer(404, { message: "Not Found" });
        served += 1;
        response.writeHead(200, { "content-type": file.content_type });
        response.end(attachmentBytes);
        return;
      }
      if (!address.pathname.startsWith("/api/v10/"))
        return answer(404, { message: "404: Not Found", code: 0 });
      const path = address.pathname.slice("/api/v10/".length);
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        return answer(400, { message: "400: Bad Request", code: 0 });
      }
      requests.push({
        method: request.method ?? "GET",
        path,
        query: Object.fromEntries(address.searchParams),
        authorization: request.headers.authorization,
        userAgent: request.headers["user-agent"],
        body,
      });
      const other = request.headers.authorization === `Bot ${OTHER_TOKEN}`;
      if (request.headers.authorization !== `Bot ${token}` && !other)
        return answer(401, { message: "401: Unauthorized", code: 0 });
      const queued = next.shift();
      if (queued) return answer(queued.status, queued.body, queued.headers);
      const result = api(
        request.method ?? "GET",
        path,
        address.searchParams,
        asRecord(body),
        other,
      );
      return answer(result.status, result.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    get token() {
      return token;
    },
    otherToken: OTHER_TOKEN,
    get attachmentsServed() {
      return served;
    },
    requests,
    messages,
    limitNext: (retryAfter, global = false) =>
      next.push({
        status: 429,
        body: {
          message: "You are being rate limited.",
          ...(retryAfter === undefined ? {} : { retry_after: retryAfter }),
          global,
        },
        headers: global
          ? { "x-ratelimit-global": "true", "x-ratelimit-scope": "global" }
          : { "x-ratelimit-scope": "user" },
      }),
    forbidNext: () =>
      next.push({ status: 403, body: { message: "Missing Permissions", code: 50013 } }),
    closeDirect: () => {
      directClosed = true;
    },
    failChannelReads: () => {
      channelReadsFail = true;
    },
    resetToken: (value) => {
      token = value;
    },
    messageContent: (on) => {
      content = on;
    },
    teamOwned: (on) => {
      team = on;
    },
    inServer: (on) => {
      joined = on;
    },
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
