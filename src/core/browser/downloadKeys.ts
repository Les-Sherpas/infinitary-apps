import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { KEY_HIDDEN } from "../keyFormats";
import { HELD_DOWNLOADS_DIR } from "../paths";
import { sha256OfFile } from "../tasks/handoverFiles";
import { hidePageKeys, namesKey } from "./keyShapes";

/**
 * The keys in a file a signed-in task browser downloads, which its crewmate
 * never reads (docs/task-browser.md, "A key in a download"). The rule of
 * what is a key is the page's own (`hidePageKeys`); this adds how a file
 * labels one: a setting's name, a table's heading, a key block's frame.
 *
 * Only text is read. A PDF, an archive, a picture or an office document
 * holds its words in a form this does not open, so it is a floor, as the
 * page's shapes are.
 */

/** Where a task's browser saves its downloads, in the task's evidence folder. */
export const DOWNLOADS_DIR = "downloads";

/** Files that are nothing but keys, in forms that are not text. */
const KEY_STORES = new Set([".p12", ".pfx", ".jks", ".keystore", ".bks", ".kdbx"]);

const SEPARATOR = /([,;\t])/;

/**
 * Where a setting's value starts, as `API_KEY=...` or `"api_key": "..."`
 * write one; nothing for other text, an address's `https://` or the `=`
 * that ends a base64 line. A search and slices, never one pattern over the
 * cell: a site chooses the text, and a pattern that backtracks over a long
 * run of spaces would hold the app.
 */
function valueStart(cell: string): number | undefined {
  const at = cell.search(/[:=]/);
  if (at < 0) return undefined;
  if (!/^[A-Za-z_]\w*$/.test(cell.slice(0, at).replace(/[{}[\]"'\s.-]/g, ""))) return undefined;
  const value = cell.slice(at + 1);
  if (value.startsWith("//") || /^=?$/.test(value.trim())) return undefined;
  return at + 1;
}

/**
 * Long runs a file publishes on purpose, which altering would only break:
 * data written into an address, a package's integrity hash, a public SSH
 * key, and a certificate or public key's block.
 */
const PUBLIC_RUN =
  /data:[\w/+.;=-]+;base64,[A-Za-z0-9+/=]+|\bsha(?:256|384|512)-[A-Za-z0-9+/=]+|\bssh-(?:rsa|ed25519) [A-Za-z0-9+/=]+|-----BEGIN (?![A-Z0-9 ]*PRIVATE)[A-Z0-9 ]+-----(?:(?!-----).)*-----END [A-Z0-9 ]+-----/g;

/** Stands for a public run while its line is judged: a private-use character no key is written in. */
const PLACE = "\uE000";

const BLOCK_BEGINS = /-----BEGIN ([A-Z0-9 ]+)-----\s*$/;
const BLOCK_ENDS = /^\s*-----END [A-Z0-9 ]+-----/;

/** A name as words: `client_secret`, `API-KEY` and `secretAccessKey` name a key as their words do. */
function asWords(name: string): string {
  return name.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

function namesKeyInFile(text: string): boolean {
  return namesKey(asWords(text));
}

/** One text file's lines, in order, each read with its keys hidden. */
export class FileKeys {
  private header: string[] | undefined;
  /** The last two lines that hold words: how far a label standing alone reaches. */
  private recent: string[] = [];
  private block: "private" | "public" | undefined;

  line(text: string): string {
    if (this.block) {
      if (BLOCK_ENDS.test(text)) {
        this.block = undefined;
        return text;
      }
      if (this.block === "public" || !text.trim()) return text;
      return text.replace(/\S(?:.*\S)?/, KEY_HIDDEN);
    }
    const begins = BLOCK_BEGINS.exec(text)?.[1];
    if (begins) this.block = begins.includes("PRIVATE") ? "private" : "public";

    const runs: string[] = [];
    const masked = text.replace(PUBLIC_RUN, (run) => {
      runs.push(run);
      return PLACE;
    });
    const read = this.words(masked);
    if (runs.length === 0) return read;
    return read.replaceAll(PLACE, () => runs.shift() ?? PLACE);
  }

  private words(text: string): string {
    if (!text.trim()) return text;
    const parts = text.split(SEPARATOR);
    const cells = parts.filter((_, at) => at % 2 === 0);
    const heads = this.header?.length === cells.length && cells.length > 1 ? this.header : [];
    const read = cells.map((cell, at) => {
      const from = valueStart(cell);
      const headed = namesKeyInFile(heads[at] ?? "");
      if (from !== undefined) {
        // The whole cell, since a value may hold a setting of its own: `{"web":{"secret":"..."`.
        const labelled = headed || namesKeyInFile(cell);
        return hidePageKeys(cell.slice(0, from)) + hidePageKeys(cell.slice(from), labelled);
      }
      const before = at > 0 ? [cells[at - 1] ?? ""] : cells.length === 1 ? this.recent : [];
      return hidePageKeys(cell, headed || namesKeyInFile(cell) || before.some(namesKeyInFile));
    });
    this.header ??= cells;
    this.recent = [...this.recent.slice(-1), text];
    return parts.map((part, at) => (at % 2 === 0 ? (read[at / 2] ?? "") : part)).join("");
  }
}

/** A file's text encoding, or nothing when its first bytes say it is not text. */
async function encodingOf(path: string): Promise<"utf8" | "utf16le" | undefined> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(5);
    await handle.read(head, 0, head.length, 0);
    if (head.toString("latin1") === "%PDF-") return undefined;
    return head[0] === 0xff && head[1] === 0xfe ? "utf16le" : "utf8";
  } finally {
    await handle.close();
  }
}

/** A line longer than this is read in parts, so a large file on one line never holds the app while it is read. */
const LINE_PART = 65_536;

/** A line and the ending it had; the last, and a part of a long one, has none. Undefined when a NUL near its start says the file is not text. */
async function* linesOf(
  path: string,
  encoding: "utf8" | "utf16le",
): AsyncGenerator<[line: string, ending: string] | undefined> {
  let rest = "";
  let first = true;
  const split = (line: string): [string, string] =>
    line.endsWith("\r") ? [line.slice(0, -1), "\r\n"] : [line, "\n"];
  for await (const chunk of createReadStream(path, encoding) as AsyncIterable<string>) {
    // Only there: one further on must not hand over a key already found.
    if (first && chunk.includes("\0")) {
      yield undefined;
      return;
    }
    first = false;
    const lines = chunk.split("\n");
    const last = lines.pop() ?? "";
    if (lines.length > 0) {
      lines[0] = rest + (lines[0] ?? "");
      rest = "";
    }
    for (const line of lines) yield split(line);
    rest += last;
    // Only between two values, so no key is cut from its label or in two.
    const between = Math.max(last.lastIndexOf(',"'), last.lastIndexOf(",{"));
    if (rest.length > LINE_PART && between > 0) {
      const at = rest.length - last.length + between;
      yield [rest.slice(0, at), ""];
      rest = rest.slice(at);
    }
  }
  if (rest) yield [rest, ""];
}

/**
 * The file with its keys hidden, a piece at a time through `write`, and
 * whether it holds any. A file that holds none, or that is not text, is the
 * crewmate's as it is, so what `write` took of it is to be thrown away.
 */
export async function readKeysHidden(
  path: string,
  write: (text: string) => Promise<void> | void,
): Promise<boolean> {
  if (KEY_STORES.has(extname(path).toLowerCase())) {
    await write(`${KEY_HIDDEN}\n`);
    return true;
  }
  const encoding = await encodingOf(path);
  if (!encoding) return false;
  const keys = new FileKeys();
  let hidden = false;
  let held = "";
  for await (const read of linesOf(path, encoding)) {
    if (!read) return false;
    const [line, ending] = read;
    const shown = keys.line(line);
    hidden ||= shown !== line;
    held += shown + ending;
    if (held.length >= 65_536) {
      await write(held);
      held = "";
    }
  }
  if (held) await write(held);
  return hidden;
}

/**
 * The whole file a download's copy was made from, for a card's files
 * (docs/card-authoring.md, "Files for the captain"). Nothing when the file
 * is no such copy, or is no longer the copy the app wrote: a file the
 * crewmate changed is its own work, and goes on the card as it is.
 */
export async function heldOriginal(copy: string): Promise<string | undefined> {
  const dir = dirname(copy);
  if (basename(dir) !== DOWNLOADS_DIR) return undefined;
  const original = join(dirname(dir), HELD_DOWNLOADS_DIR, basename(copy));
  const there = await lstat(original).catch(() => undefined);
  if (!there?.isFile()) return undefined;
  const hash = createHash("sha256");
  await readKeysHidden(original, (text) => void hash.update(text));
  return hash.digest("hex") === (await sha256OfFile(copy)) ? original : undefined;
}
