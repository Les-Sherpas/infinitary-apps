import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODULE_WEBRTC_GUARD } from "@shared/plugins/frameWebRtc";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readPanelGraph } from "./panelGraph";

// Two modules as the panel compiler writes them: imports rewritten to the frame's library, and one of the panel's own.
const PANEL = `import { jsx } from "app-frame://lib/react-jsx-runtime.mjs";
import { Rows } from "./lib/rows.mjs";
export default function Panel(props) {
  return jsx(Rows, { rows: props.rows });
}
`;
const ROWS = `import { jsx } from "app-frame://lib/react-jsx-runtime.mjs";
export function Rows({ rows }) {
  return jsx("ul", { children: rows.map((row) => jsx("li", { children: row.title }, row.id)) });
}
`;

describe("readPanelGraph", () => {
  // INF-14701: a panel's module can run again in a frame the panel makes, so
  // every file its frame can load opens with the WebRTC guard.
  it("serves each compiled module opening with the frame's WebRTC guard, its own bytes after it", async () => {
    const dir = scratchDir("infinitary-panel-graph-");
    mkdirSync(join(dir, "lib"));
    writeFileSync(join(dir, "panel.mjs"), PANEL);
    writeFileSync(join(dir, "lib", "rows.mjs"), ROWS);
    writeFileSync(join(dir, "README.txt"), "Not a module.");
    const files = await readPanelGraph(dir);
    expect(
      Object.fromEntries([...files].map(([path, bytes]) => [path, Buffer.from(bytes).toString()])),
    ).toEqual({
      "panel.mjs": `${MODULE_WEBRTC_GUARD}${PANEL}`,
      "lib/rows.mjs": `${MODULE_WEBRTC_GUARD}${ROWS}`,
    });
  });
});
