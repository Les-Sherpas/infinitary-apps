import {
  close,
  closeSync,
  fstatSync,
  fsync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** Where one line of a log sits in its file: its first byte, and its length in bytes without its newline. */
export type LineSpot = { at: number; bytes: number };

/**
 * How much of a log one read takes in: a log is read a piece at a time, so
 * reading one holds at most its longest line and one piece, never the whole
 * file, which for a long conversation's answers on the home runs to tens of
 * megabytes.
 */
const PIECE_BYTES = 1024 * 1024;

/**
 * One append-only JSON-lines file that a quit or crash may cut mid-line:
 * the one writer of the home's ledger for a conversation on another
 * computer (`PlacedLedger`) and of that computer's own orders
 * (`PlacedTasks`). That computer's outbox is only read through it: its
 * own thread writes it (`OutboxWriter`).
 *
 * - A line is one JSON value; a line that does not parse is one a stop cut
 *   short, and is read as absent.
 * - An append after a cut line starts on a fresh line, so the new line is
 *   never glued onto the cut one and lost with it at the next read.
 * - An append is synced to disk before it returns, or before the promise
 *   `appendThenSync` returns resolves, so a line its writer reads as kept
 *   is one a power loss keeps too.
 * - Each line read or appended says where it sits (`LineSpot`), so its
 *   reader can read it again by itself (`lineAt`) instead of keeping it.
 */
export class AppendLog {
  /** This log's own last append ended its line, so only a file another run left can end cut. */
  private ended = false;

  constructor(
    readonly file: string,
    /** The file's permissions when this log creates it. */
    private readonly mode = 0o600,
  ) {}

  /** Each whole line that `parse` accepts, oldest first; a missing file holds none. */
  read<T>(parse: (value: unknown) => T | undefined): T[] {
    const values: T[] = [];
    this.scan(parse, (value) => {
      values.push(value);
    });
    return values;
  }

  /**
   * Hands `visit` each whole line that `parse` accepts with where it sits,
   * oldest first, reading the file a piece at a time; a missing file holds
   * none. Only a missing file reads as empty: an unreadable one throws, since
   * read as empty it would answer as if nothing were kept and append to
   * lines never read.
   */
  scan<T>(
    parse: (value: unknown) => T | undefined,
    visit: (value: T, spot: LineSpot) => void,
  ): void {
    let fd: number;
    try {
      fd = openSync(this.file, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const take = (line: Buffer, at: number) => {
      if (line.length === 0) return;
      const value = parsedLine(line, parse);
      if (value !== undefined) visit(value, { at, bytes: line.length });
    };
    try {
      const piece = Buffer.alloc(PIECE_BYTES);
      // The parts of a line begun in earlier pieces, joined once its newline comes.
      const begun: Buffer[] = [];
      let start = 0;
      let position = 0;
      for (;;) {
        const read = readSync(fd, piece, 0, piece.length, position);
        if (read === 0) break;
        const bytes = piece.subarray(0, read);
        let from = 0;
        for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, from)) {
          const rest = bytes.subarray(from, end);
          take(begun.length > 0 ? Buffer.concat([...begun.splice(0), rest]) : rest, start);
          from = end + 1;
          start = position + from;
        }
        // A copy: the next read writes over this piece.
        if (from < read) begun.push(Buffer.from(bytes.subarray(from)));
        position += read;
      }
      if (begun.length > 0) take(Buffer.concat(begun), start);
    } finally {
      closeSync(fd);
    }
  }

  /** Appends each value as its own line, synced before it returns. */
  append(values: readonly unknown[]): void {
    if (values.length === 0) return;
    const { fd } = this.write(values);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  /**
   * Appends each value as its own line before it returns, in order with
   * every other append, and says where each one sits; `synced` resolves once
   * they are synced to disk. The sync waits on the disk in the thread pool,
   * not the main thread: on macOS it flushes the drive's own cache (libuv's
   * `F_FULLFSYNC`), which takes hundreds of milliseconds while other writes
   * are under way.
   */
  appendThenSync(values: readonly unknown[]): { spots: LineSpot[]; synced: Promise<void> } {
    if (values.length === 0) return { spots: [], synced: Promise.resolve() };
    const { fd, spots } = this.write(values);
    const synced = new Promise<void>((done, fail) => {
      fsync(fd, (unsynced) => {
        close(fd, (unclosed) => {
          const failed = unsynced ?? unclosed;
          if (failed) fail(failed);
          else done();
        });
      });
    });
    return { spots, synced };
  }

  /** Opens the file and writes the lines whole; the caller syncs and closes the descriptor it answers. */
  private write(values: readonly unknown[]): { fd: number; spots: LineSpot[] } {
    mkdirSync(dirname(this.file), { recursive: true });
    const fd = openSync(this.file, "a+", this.mode);
    try {
      const { size } = fstatSync(fd);
      const fresh = !this.ended && endsCut(fd, size) ? "\n" : "";
      const lines = values.map((value) => JSON.stringify(value));
      const spots: LineSpot[] = [];
      let at = size + fresh.length;
      for (const line of lines) {
        const bytes = Buffer.byteLength(line);
        spots.push({ at, bytes });
        at += bytes + 1;
      }
      writeFileSync(fd, `${fresh}${lines.map((line) => `${line}\n`).join("")}`);
      this.ended = true;
      return { fd, spots };
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }
}

/**
 * The value of the one line at `spot` in `file`, read by itself; undefined
 * when the file is gone, ends before it, or the bytes there are not one
 * whole JSON value, as when the file was written again since the spot was
 * read. A file that cannot be read throws.
 */
export function lineAt(file: string, spot: LineSpot): unknown {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const line = Buffer.alloc(spot.bytes);
    if (readSync(fd, line, 0, spot.bytes, spot.at) < spot.bytes) return undefined;
    return parsedLine(line, (value) => value);
  } finally {
    closeSync(fd);
  }
}

function parsedLine<T>(line: Buffer, parse: (value: unknown) => T | undefined): T | undefined {
  try {
    return parse(JSON.parse(line.toString("utf8")));
  } catch {
    return undefined;
  }
}

/** Whether the file's last byte ends a line short of its newline: a stop cut it. */
function endsCut(fd: number, size: number): boolean {
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(fd, last, 0, 1, size - 1);
  return last[0] !== 0x0a;
}
