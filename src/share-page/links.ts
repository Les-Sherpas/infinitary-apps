/**
 * Which of a card's links the page offers to open (docs/card-links.md, "Links"). The card is a stranger's and the
 * page is public, so it opens an https address and never one on the viewer's own computer or phone, where a link
 * reaches a program the viewer runs for themselves, whatever its scheme.
 *
 * The address is read as the browser reads it (`URL`), which writes every spelling of a host - a whole number, hex,
 * octal, a short form, escapes, IPv4 inside IPv6 - in one form, so only that form is checked here. A name that some
 * resolver answers with a loopback address is beyond what the page can know before it opens the link.
 */

export type LinkVerdict = "opens" | "own-computer" | "not-https";

export function linkVerdict(href: string): LinkVerdict {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "not-https";
  }
  if (onOwnComputer(url.hostname)) return "own-computer";
  return url.protocol === "https:" ? "opens" : "not-https";
}

/** Whether a host, as `URL` writes it, is the viewer's own computer or phone. */
function onOwnComputer(hostname: string): boolean {
  // Trailing dots name the same host to a resolver (`localhost.`). `URL` keeps them, and two of them keep it from
  // reading `0x7f.1..` as IPv4, so the host is read again without them.
  const host = readHost(hostname.replace(/\.+$/, ""));
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const ipv4 = ipv4Within(host);
  if (ipv4 === undefined) return false;
  // 127.0.0.0/8 is loopback; 0.0.0.0 reaches this computer on macOS and Linux, and the rest of 0.0.0.0/8 names no
  // other host.
  const first = Math.floor(ipv4 / 2 ** 24);
  return first === 127 || first === 0;
}

function readHost(host: string): string {
  try {
    return new URL(`https://${host}/`).hostname;
  } catch {
    return host.toLowerCase();
  }
}

/**
 * The IPv4 address a host reaches: one written as IPv4, or one inside IPv6 as `::a.b.c.d` or `::ffff:a.b.c.d`,
 * where `::1` and `::` are the first form's 0.0.0.1 and 0.0.0.0.
 */
function ipv4Within(host: string): number | undefined {
  const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (dotted) return dotted.slice(1).reduce((value, part) => value * 256 + Number(part), 0);
  if (!host.startsWith("[") || !host.endsWith("]")) return undefined;
  const words = ipv6Words(host.slice(1, -1));
  if (!words || words.slice(0, 5).some((word) => word !== 0)) return undefined;
  const [, , , , , prefix = -1, high = 0, low = 0] = words;
  return prefix === 0 || prefix === 0xffff ? high * 65536 + low : undefined;
}

/** An IPv6 address as `URL` writes it, lowercase hex with `::` for its longest run of zeros, as its eight words. */
function ipv6Words(text: string): number[] | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const read = (half: string | undefined): number[] =>
    half
      ? half.split(":").map((word) => (/^[0-9a-f]{1,4}$/.test(word) ? parseInt(word, 16) : NaN))
      : [];
  const front = read(halves[0]);
  const back = read(halves[1]);
  const gap = halves.length === 2 ? 8 - front.length - back.length : 0;
  if (gap < 0) return undefined;
  const words = [...front, ...new Array<number>(gap).fill(0), ...back];
  return words.length === 8 && words.every((word) => !Number.isNaN(word)) ? words : undefined;
}
