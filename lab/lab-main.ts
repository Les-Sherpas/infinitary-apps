// Lab: how long the built-in task browser takes to answer pointer input.
import { createServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { createTaskBrowserHost } from "@labroot/src/main/host/taskBrowser";

const OUT = process.env.LAB_OUT ?? "lab-out";
const LABEL = process.env.LAB_LABEL ?? "run";
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (line: string) => {
  const text = `${((Date.now() - t0) / 1000).toFixed(3)} ${line}`;
  appendFileSync(join(OUT, `${LABEL}.log`), `${text}\n`);
  process.stdout.write(`${text}\n`);
};
app.setPath("userData", join(OUT, `userdata-${LABEL}`));
app.on("window-all-closed", () => {});
const RECORD = `<script>window.log=[];window.moves=[];window.rafs=0;for(const t of ['mousedown','mouseup','click','dragstart','drop','dragend'])addEventListener(t,e=>log.push(t+(e.target.id?'#'+e.target.id:'')),{capture:true});addEventListener('dragover',e=>e.preventDefault());addEventListener('mousemove',e=>moves.push(e.clientX),{capture:true});</script>`;
const DND = `<div id="item" draggable="true" style="position:absolute;left:20px;top:200px;width:80px;height:30px;background:#fc0">item</div><div id="well" style="position:absolute;left:300px;top:200px;width:100px;height:40px;background:#cfc">well</div>`;
const port = { page: 0, frame: 0, inner: 0 };
const PAGE = () => `<!doctype html><title>page</title><style>body{margin:0;font:18px sans-serif;height:3000px}iframe{position:absolute;border:0;left:40px;top:140px;width:500px;height:300px;background:#eef}#slider{position:absolute;left:40px;top:600px;width:300px}</style>${RECORD}<iframe id="plain" src="http://127.0.0.1:${port.frame}/"></iframe><input id="slider" type="range" min="0" max="100" value="0"><div style="position:absolute;top:450px;left:0">${DND.replace("item\"", "item\"")}</div>`;
const FRAME = () => `<!doctype html><title>plain</title><style>body{margin:0;font:16px sans-serif;height:900px}#words{position:absolute;left:20px;top:60px}iframe{position:absolute;left:30px;top:100px;width:260px;height:80px;border:0;background:#fed}</style>${RECORD}<p id="words">Select these words here please</p><iframe id="inner" src="http://localhost:${port.inner}/"></iframe>${DND}`;
const INNER = `<!doctype html><title>inner</title>${RECORD}<button id="deep">Deep</button>`;
const serve = async (page: () => string) => {
  const server = createServer((_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(page()); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as { port: number }).port;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
  log(`electron ${process.versions.electron} platform=${process.platform} ozone=${app.commandLine.getSwitchValue("ozone-platform")} offscreen=${process.env.LAB_OFFSCREEN ?? "0"} fix=${process.env.LAB_FIX ?? "0"}`);
  port.inner = await serve(() => INNER);
  port.frame = await serve(FRAME);
  port.page = await serve(PAGE);
  const guard = await serve(() => "");
  const names = new Map<string, string>();
  const noop = () => undefined;
  const page = await createTaskBrowserHost().open({
    viewport: { width: 1280, height: 800 }, allow: () => true,
    proxy: { host: "127.0.0.1", port: guard, username: "lab", password: "lab" },
    onRefused: noop, onDownload: noop, onNavigated: noop, onLoadFailed: noop, onDialog: noop, onFileChooser: noop, onPicker: noop,
    onPopup: noop, onPageError: noop, onConsole: noop, onNetwork: noop, onGone: (r: string) => log(`gone ${r}`), onClosed: noop, onAsk: async () => false,
  } as never);
  const win = BrowserWindow.getAllWindows().at(-1);
  if (!win) throw new Error("no window");
  const dbg = win.webContents.debugger;
  dbg.on("message", (_e, method, params) => {
    const p = params as { sessionId: string };
    if (method === "Target.attachedToTarget") names.set(p.sessionId, "");
    if (method === "Target.detachedFromTarget") names.delete(p.sessionId);
  });
  const evaluate = async (id: string | undefined, expression: string) => (await dbg.sendCommand("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, id)).result.value;
  const heard = async (label: string) => {
    for (const id of [undefined, ...names.keys()]) {
      const said = await evaluate(id, "(()=>{const l=log.splice(0),m=moves.splice(0);return (l.length||m.length)?document.title+': '+l.join(' ')+' moves='+m.length+' distinct='+new Set(m).size:''})()").catch(() => "");
      if (said) log(`    ${label} -> ${said}`);
    }
  };
  let limit = 12_000;
  const timed = async (label: string, work: () => Promise<unknown>) => {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const how = await Promise.race([work().then((n) => `${n ?? ""}`, (e) => `error ${e}`), new Promise<string>((r) => { timer = setTimeout(() => r("GAVE UP"), limit); })]);
    clearTimeout(timer);
    log(`  ${label}: ${Date.now() - started} ms ${how}`);
    await heard(label);
  };
  const pointer = (type: "down" | "move" | "up", x: number, y: number, button = "none") => page.input({ kind: "pointer", type, x, y, button, clickCount: type === "move" ? 0 : 1, modifiers: 0 } as never);
  const round = async (label: string) => {
    log(label);
    await sleep(1500);
    await heard("before");
    const moves = (x: number, y: number) => async () => { const spent: number[] = []; for (let i = 0; i < 10; i++) { const s = performance.now(); await pointer("move", x + i, y); spent.push(performance.now() - s); } return spent.map((v) => v.toFixed(1)).join(" "); };
    await timed("10 moves on the page", moves(700, 300));
    await timed("10 moves over a frame", moves(300, 180));
    await timed("10 moves over a nested frame", moves(100, 280));
    await timed("click", () => page.click({ x: 700, y: 300 } as never));
    await timed("hover then click in frame", () => page.click({ x: 400, y: 180 } as never));
    await timed("slider drag", async () => { await pointer("move", 50, 610); await pointer("down", 50, 610, "left"); for (let i = 1; i <= 12; i++) await pointer("move", 50 + i * 12, 610, "left"); await pointer("up", 194, 610, "left"); return `value=${await evaluate(undefined, "document.getElementById('slider').value")}`; });
    const drag = (ax: number, ay: number, bx: number, by: number) => async () => { await pointer("move", ax, ay); await pointer("down", ax, ay, "left"); for (let i = 1; i <= 12; i++) await pointer("move", ax + ((bx - ax) * i) / 12, ay + ((by - ay) * i) / 12, "left"); await pointer("up", bx, by, "left"); };
    await timed("select words in a frame", drag(62, 218, 300, 218));
    for (const id of names.keys()) { const s = await evaluate(id, "document.title==='plain'?String(getSelection()):''").catch(() => ""); if (s) log(`    selected ${JSON.stringify(s)}`); }
    for (const id of names.keys()) await evaluate(id, "getSelection().removeAllRanges()").catch(() => 0);
    await timed("draggable on the page", drag(40, 665, 350, 670));
    await timed("draggable in a frame", drag(80, 355, 390, 360));
    await timed("two animation frames", () => evaluate(undefined, "new Promise(d=>requestAnimationFrame(()=>requestAnimationFrame(()=>d(1))))"));
    await timed("wheel", () => page.scroll("down")); await page.scroll("top");
    await timed("picture", async () => { const s = await page.capture({ fullPage: false } as never); return s ? "taken" : "none"; });
  };
  const url = (name: string) => `http://${name}:${port.page}/`;
  await page.load(url("localhost"));
  await round("== unwatched, first page");
  await page.load(url("127.0.0.1"));
  await round("== unwatched, after a move to another site");
  await page.load(url("localhost"));
  let frames = 0;
  const stop = page.watch(() => { frames += 1; });
  await round("== watched");
  log(`  live pictures ${frames}`);
  stop();
  page.close();
  log("done");
  app.exit(0);
}
void app.whenReady().then(main).catch((error) => { log(`lab failed ${error?.stack ?? error}`); app.exit(2); });
setTimeout(() => { log("lab over its limit"); app.exit(3); }, 400_000);
