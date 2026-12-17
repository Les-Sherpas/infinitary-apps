import { ElementType, parseDocument } from "htmlparser2";

/**
 * Whether a card carries scripts of its own (docs/card-links.md, "Where a card's own scripts run"): a script element,
 * an `on…` attribute, a `javascript:` address, or any of those inside an inline frame's `srcdoc`. The share page shows
 * such a card only as its warning page, and the app's Share panel can tell the author so before a link is made.
 *
 * This is the choice of what to show, not the wall: the frame's policy runs only the app's own scripts by hash, so a
 * script this parse misses still does not run; the card is then drawn with it dead.
 */

type Node = {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: Node[];
};

const SCRIPT_ADDRESS = /^javascript:/i;

/** An address without control characters or spaces anywhere, which reads every address a browser would run as script. */
function bare(address: string): string {
  let kept = "";
  for (const character of address) {
    const code = character.charCodeAt(0);
    if (code > 0x20 && code !== 0x7f) kept += character;
  }
  return kept;
}

function carries(nodes: readonly Node[]): boolean {
  for (const node of nodes) {
    if (node.type === ElementType.Script) return true;
    if (node.type !== ElementType.Tag && node.type !== ElementType.Style) continue;
    for (const [name, value] of Object.entries(node.attribs ?? {})) {
      if (name.toLowerCase().startsWith("on")) return true;
      if (SCRIPT_ADDRESS.test(bare(value))) return true;
      if (name.toLowerCase() === "srcdoc" && cardCarriesScripts(value)) return true;
    }
    if (carries(node.children ?? [])) return true;
  }
  return false;
}

export function cardCarriesScripts(html: string): boolean {
  return carries(parseDocument(html, { decodeEntities: true }).children as Node[]);
}
