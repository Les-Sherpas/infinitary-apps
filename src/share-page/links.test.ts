import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../tests/helpers/seededRandom";
import { type LinkVerdict, linkVerdict } from "./links";

// INF-15032, from INF-14511's page rule "a stranger's card on a public page opens only https addresses, never one on
// the viewer's own computer": a card's link is offered Open only when it is https and its host is not the viewer's
// own computer or phone - localhost or a name under .localhost, or an IPv4 address in 127.0.0.0/8 or 0.0.0.0/8
// written alone or inside IPv6 - however the address is written.
//
// Each case picks a host by what it is (so whether it is this computer is known before it is written), writes it in
// one of the spellings a browser reads as that host, and puts it under a scheme. The expected verdict comes from
// those choices, never from parsing the address.

const SEED = 0x15032;
const CASES = 4000;

type Host = { written: string; own: boolean; kind: string };

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const TLDS = ["com", "dev", "org", "io", "example", "app"] as const;

function int(next: () => number, below: number): number {
  return Math.floor(next() * below);
}

function label(next: () => number): string {
  const size = 1 + int(next, 8);
  let text = "";
  for (let at = 0; at < size; at += 1) text += LETTERS[int(next, LETTERS.length)];
  return text;
}

/** Spellings `URL` reads as the same host: capitals, full-width forms, escapes, a tab or new line inside. */
function respell(next: () => number, text: string): string {
  let out = "";
  for (const char of text) {
    const roll = next();
    if (roll < 0.1 && /[0-9a-z.]/.test(char))
      out += String.fromCharCode(char.charCodeAt(0) + 0xfee0);
    else if (roll < 0.2) out += `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`;
    else if (roll < 0.35) out += char.toUpperCase();
    else out += char;
    if (next() < 0.03) out += pickFrom(next, ["\t", "\n"]);
  }
  return out;
}

function dots(next: () => number): string {
  return ".".repeat(pickFrom(next, [0, 0, 0, 1, 2]));
}

function ownName(next: () => number): Host {
  const labels = Array.from({ length: int(next, 3) }, () => label(next));
  const written = respell(next, [...labels, "localhost"].join(".")) + dots(next);
  return { written, own: true, kind: "own name" };
}

function otherName(next: () => number): Host {
  const name = pickFrom(next, [
    () => `${label(next)}.${pickFrom(next, TLDS)}`,
    () => `localhost.${label(next)}.${pickFrom(next, TLDS)}`,
    () => `${label(next)}localhost.${pickFrom(next, TLDS)}`,
    () => `localhost${label(next)}.${pickFrom(next, TLDS)}`,
    () => `${label(next)}.localhost.${pickFrom(next, TLDS)}`,
  ])();
  return { written: respell(next, name) + dots(next), own: false, kind: "other name" };
}

/** A number in decimal, hex or octal, as the IPv4 parser reads each part. */
function numeral(next: () => number, value: number): string {
  const way = int(next, 3);
  if (way === 1)
    return `0${next() < 0.5 ? "x" : "X"}${"0".repeat(int(next, 2))}${value.toString(16)}`;
  if (way === 2 && value > 0) return `0${value.toString(8)}`;
  return String(value);
}

function ipv4Value(next: () => number): number {
  const first = pickFrom(next, [127, 127, 0, int(next, 256), int(next, 256), int(next, 256)]);
  return first * 2 ** 24 + int(next, 2 ** 24);
}

function bytes(value: number): number[] {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256);
}

function ipv4(next: () => number): Host {
  const value = ipv4Value(next);
  const [a = 0, b = 0, c = 0, d = 0] = bytes(value);
  const parts = pickFrom(next, [
    [a, b, c, d],
    [a, b, c * 256 + d],
    [a, b * 65536 + c * 256 + d],
    [value],
  ]);
  const written = respell(next, parts.map((part) => numeral(next, part)).join(".")) + dots(next);
  return { written, own: a === 127 || a === 0, kind: "IPv4" };
}

function hex(next: () => number, word: number): string {
  const text = next() < 0.3 ? word.toString(16).padStart(4, "0") : word.toString(16);
  return next() < 0.3 ? text.toUpperCase() : text;
}

/** Eight words written out, or with `::` standing for one run of zeros, and the last two as dotted IPv4. */
function ipv6(next: () => number, words: number[], dotted: boolean): string {
  const tail = dotted ? [bytes((words[6] ?? 0) * 65536 + (words[7] ?? 0)).join(".")] : [];
  const head = (dotted ? words.slice(0, 6) : words).map((word) => hex(next, word));
  const zeros = head.flatMap((word, at) => (Number.parseInt(word, 16) === 0 ? [at] : []));
  if (zeros.length > 0 && next() < 0.7) {
    const start = pickFrom(next, zeros);
    let end = start;
    while (end + 1 < head.length && Number.parseInt(head[end + 1] ?? "", 16) === 0) end += 1;
    const before = head.slice(0, start).join(":");
    const after = [...head.slice(end + 1), ...tail].join(":");
    return `[${before}::${after}]`;
  }
  return `[${[...head, ...tail].join(":")}]`;
}

function ipv4InIpv6(next: () => number): Host {
  const value = pickFrom(next, [ipv4Value(next), 0, 1]);
  const prefix = pickFrom(next, [0, 0xffff]);
  const words = [0, 0, 0, 0, 0, prefix, Math.floor(value / 65536), value % 65536];
  const first = bytes(value)[0];
  return {
    written: ipv6(next, words, prefix === 0xffff || value > 0xffff ? next() < 0.5 : false),
    own: first === 127 || first === 0,
    kind: "IPv4 in IPv6",
  };
}

function otherIpv6(next: () => number): Host {
  const words = Array.from({ length: 8 }, () => (next() < 0.4 ? 0 : int(next, 0x10000)));
  if (next() < 0.5) words[0] = 1 + int(next, 0xffff);
  else {
    words.fill(0, 0, 5);
    words[5] = pickFrom(next, [1, 2, 0xfffe, 0x64, 0xff9b]);
  }
  return { written: ipv6(next, words, false), own: false, kind: "other IPv6" };
}

const HOSTS = [ownName, otherName, ipv4, ipv4InIpv6, otherIpv6] as const;
const WITH_HOST = ["https", "http", "wss", "ws", "ftp"] as const;
const WITHOUT_HOST = [
  (host: string) => `mailto:events@${host}`,
  (host: string) => `javascript:open('https://${host}/')`,
  (host: string) => `//${host}/office-hours`,
  (host: string) => `file://${host}/office-hours`,
] as const;

type Case = { href: string; host: Host; scheme: string | undefined };

function link(next: () => number): Case {
  const host = pickFrom(next, HOSTS)(next);
  if (next() < 0.15)
    return { href: pickFrom(next, WITHOUT_HOST)(host.written), host, scheme: undefined };
  const scheme = next() < 0.6 ? "https" : pickFrom(next, WITH_HOST);
  const userinfo = next() < 0.15 ? "sam:pass@" : "";
  const port = next() < 0.4 ? `:${1 + int(next, 65535)}` : "";
  const path = pickFrom(next, ["", "/", "/office-hours?month=may#agenda"]);
  const slashes = pickFrom(next, ["//", "//", "//", "\\\\", "/\\", ""]);
  const spaces = next() < 0.1 ? " " : "";
  const written = [...scheme].map((char) => (next() < 0.3 ? char.toUpperCase() : char)).join("");
  return {
    href: `${spaces}${written}:${slashes}${userinfo}${host.written}${port}${path}${spaces}`,
    host,
    scheme,
  };
}

function expected(item: Case): LinkVerdict | "refused" {
  if (item.scheme === undefined) return "refused";
  if (item.host.own) return "own-computer";
  return item.scheme === "https" ? "opens" : "not-https";
}

describe("which links a shared card's page offers to open", () => {
  it("opens only https off the viewer's own computer, however the address is written", () => {
    const next = seededRandom(SEED);
    const seen = new Map<string, number>();
    const wrong: { href: string; kind: string; expected: string; got: LinkVerdict }[] = [];
    for (let at = 0; at < CASES; at += 1) {
      const item = link(next);
      const want = expected(item);
      const got = linkVerdict(item.href);
      const right = want === "refused" ? got !== "opens" : got === want;
      if (!right) wrong.push({ href: item.href, kind: item.host.kind, expected: want, got });
      const bucket = `${item.host.kind} ${want}`;
      seen.set(bucket, (seen.get(bucket) ?? 0) + 1);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // Every kind of host reached every verdict it can take, so the generator cannot narrow without failing here.
    for (const kind of ["own name", "IPv4", "IPv4 in IPv6"])
      for (const want of ["own-computer", "refused"])
        expect(seen.get(`${kind} ${want}`) ?? 0, `${kind} ${want}`).toBeGreaterThan(20);
    for (const kind of ["other name", "IPv4", "IPv4 in IPv6", "other IPv6"])
      for (const want of ["opens", "not-https"])
        expect(seen.get(`${kind} ${want}`) ?? 0, `${kind} ${want}`).toBeGreaterThan(20);
  });
});
