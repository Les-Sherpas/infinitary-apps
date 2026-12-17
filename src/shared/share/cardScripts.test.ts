import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardCarriesScripts } from "./cardScripts";

// The captain's pick on the shared card page: "Show the warning page for cards with scripts". The rule: a card body
// carrying a script in any form - a script element, an on-attribute, a javascript: address, or any of those inside
// an inline frame's srcdoc - is told apart from one that carries none, whatever else the card holds.

const cards = join(import.meta.dirname, "../../../tests/share-page/cards");

/** Markup real cards are made of, none of it a script. */
const PLAIN = [
  "<p>Anyone adds a book, and everyone votes on the next one.</p>",
  '<figure aria-label="Flow"><svg viewBox="0 0 750 40" width="100%"><rect x="0" y="0" width="80" height="20" fill="var(--bg-2)"/><text x="4" y="14">Read</text></svg></figure>',
  "<table><tr><th>Week</th><th>Who</th></tr><tr><td>1</td><td>Anyone</td></tr></table>",
  '<fieldset><legend>Pace</legend><label><input type="radio" name="pace" value="monthly"> Monthly</label></fieldset>',
  "<details open><summary>More</summary><p>Only <code>onclick=</code> in words, and javascript: as a word.</p></details>",
  '<a href="https://example.com/javascript:/docs">a page about javascript:</a>',
  '<img src="data:image/png;base64,iVBORw0KGgo=" alt="A diagram">',
  '<p data-inf-target="12" data-online="yes">Data attributes that start with on are not handlers.</p>',
  "<pre>&lt;script&gt;alert(1)&lt;/script&gt;</pre>",
  '<iframe srcdoc="&lt;p&gt;A quiet frame&lt;/p&gt;" title="Note"></iframe>',
];

/** Every form a script can take in a card's markup, each with the cases and spacing browsers still read. */
const SCRIPTS = [
  "<script>document.title = 1</script>",
  '<SCRIPT src="https://example.com/x.js"></SCRIPT>',
  "<svg><script>1</script></svg>",
  '<button onclick="go()">Go</button>',
  '<img src="data:," ONERROR="go()" alt="">',
  '<details ontoggle="go()"><summary>x</summary></details>',
  '<a href="javascript:go()">Go</a>',
  '<a href="  JaVaScRiPt:go()">Go</a>',
  '<a href="java&#9;script:go()">Go</a>',
  '<form><button formaction="javascript:go()">Go</button></form>',
  '<svg><a xlink:href="javascript:go()"><text>Go</text></a></svg>',
  '<iframe srcdoc="&lt;script&gt;go()&lt;/script&gt;"></iframe>',
  '<iframe srcdoc="&lt;img src=x onerror=go()&gt;"></iframe>',
];

/** A small seeded generator, so every run tries the same cases. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("cardCarriesScripts", () => {
  it("tells every generated card with a script from one without, whatever surrounds it", () => {
    const random = seeded(14511);
    const pick = <T>(list: readonly T[]): T => {
      const chosen = list[Math.floor(random() * list.length)];
      if (chosen === undefined) throw new Error("an empty list of pieces");
      return chosen;
    };
    for (let n = 0; n < 2_000; n += 1) {
      const parts = Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(PLAIN));
      const scripted = random() < 0.5;
      if (scripted) parts.splice(Math.floor(random() * (parts.length + 1)), 0, pick(SCRIPTS));
      const html = parts.join(random() < 0.5 ? "\n" : "");
      expect(cardCarriesScripts(html), html).toBe(scripted);
    }
  });

  it("finds every form on its own", () => {
    for (const script of SCRIPTS) expect(cardCarriesScripts(script), script).toBe(true);
    for (const plain of PLAIN) expect(cardCarriesScripts(plain), plain).toBe(false);
  });

  it("reads the test plan card with its playable preview as scripted, and without it as plain", () => {
    expect(cardCarriesScripts(readFileSync(join(cards, "plan.html"), "utf8"))).toBe(true);
    expect(cardCarriesScripts(readFileSync(join(cards, "plan-without-preview.html"), "utf8"))).toBe(
      false,
    );
    expect(cardCarriesScripts(readFileSync(join(cards, "decision.html"), "utf8"))).toBe(false);
  });
});
