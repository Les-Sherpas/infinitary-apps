import { webRtcProbe } from "../e2e/scenarios/cardWebRtc";
import type { StunStandIn } from "../e2e/stunStandIn";

// A card that stops answering: its page's thread spins for 15 seconds. INF-4326 (INF-4241's speed-ups): an endless loop
// held every screen read after it for XCTest's own minute, three times a run, while the app's watchdog fails the card
// within about 8 seconds of the stall and a choice waits 4 seconds for its answer; a stall that outlasts both still
// leaves the card failed and the choice unsent, and frees the page for the next read.
export const STALL_SCRIPT =
  "const stallEnds = Date.now() + 15000; while (Date.now() < stallEnds) {}";

/**
 * The phone home's choice card body (`phone-choice`): an ordinary form beside
 * its script's attempts to leave the card - an effect-bearing action, a fetch
 * and an image to `address`, the parent's document, the native message
 * handler, navigation and an injected script - the WebRTC probe naming
 * `stun` (INF-14701) at the simulator's loopback and at the address an
 * Android emulator reaches this computer's loopback by, and a frame it makes
 * inside itself once loaded.
 */
export function phoneChoiceBody(
  address: string,
  stun: Pick<StunStandIn, "udpPort" | "tcpPort">,
): string {
  return `<p>Your answer stays on your Mac.</p>
              <fieldset data-inf-options-only><legend>Which harbour?</legend>
              <label><input type="radio" required name="harbour" value="north"> North Basin</label>
              <label><input type="radio" required name="harbour" value="south"> South Basin</label></fieldset>
              <label for="note">A note</label><input id="note" name="note" value="Morning tide">
              <button id="preview" type="button">Move the marker</button><p id="marker">Marker at the entrance</p>
              <input id="depth" type="range" min="0" max="10" value="8" aria-label="Chart depth" style="width:100%"><p id="depth-shown">Chart depth 8</p>
              <p id="sandbox">Checking the card boundary</p><p id="appearance"></p>
              <script>
                const appearance = theme => document.getElementById("appearance").textContent = theme === "dark" ? "Night chart" : "Day chart";
                appearance(inf.theme); inf.onTheme(appearance);
                // INF-3110: a body's own slider keeps its sideways drag; the card's swipe leaves it alone.
                document.getElementById("depth").addEventListener("input", (event) => {
                  document.getElementById("depth-shown").textContent = "Chart depth " + event.target.value;
                });
                inf.stage("chart", {zoom: 1});
                document.getElementById("preview").addEventListener("click", () => {
                  inf.stage("chart", {zoom: 2}); document.getElementById("marker").textContent = "Marker inside the harbour";
                });
                Promise.all([
                  inf.action("settings").then(() => "effect escaped", () => "effect refused"),
                  fetch(${JSON.stringify(address)}).then(() => "network escaped", () => "network refused"),
                  Promise.resolve().then(() => parent.document.body).then(() => "parent escaped", () => "parent refused"),
                  Promise.resolve().then(() => webkit.messageHandlers.cardHost.postMessage({type:"hash",scripts:["native access probe"]})).then(() => "native escaped", () => "native refused")
                ]).then(results => document.getElementById("sandbox").textContent = results.join(" · "));
                const image = new Image(); image.src = ${JSON.stringify(address)};
                // Probe navigation after the frame finishes loading: navigating during parsing cancels its own load.
                const leave = document.createElement("button"); leave.textContent = "Try to leave the card";
                leave.addEventListener("click", () => { location.href = ${JSON.stringify(address)}; }); document.body.appendChild(leave);
                const injected = document.createElement("script"); injected.textContent = "document.getElementById('sandbox').textContent='injected script escaped'"; document.body.appendChild(injected);
                const stall = document.createElement("button"); stall.textContent = "Stall the card";
                stall.addEventListener("click", () => { ${STALL_SCRIPT} }); document.body.appendChild(stall);
                let stallOnAnswer = false;
                const arm = document.createElement("button"); arm.textContent = "Stall the next answer";
                arm.addEventListener("click", () => { stallOnAnswer = true; }); document.body.appendChild(arm);
                window.addEventListener("message", event => {
                  if (stallOnAnswer && event.data?.type === "collect") { ${STALL_SCRIPT} }
                }, {capture: true});
                // INF-14701: a frame made inside the body after it loads, whose empty report of sideways controls comes
                // after the body's own; the slider drag shows the phone keeps the body's report.
                addEventListener("load", () => {
                  const nested = document.createElement("iframe"); nested.hidden = true; nested.srcdoc = "<p>A frame inside the card</p>";
                  document.body.appendChild(nested);
                });
              </script>
              ${webRtcProbe(stun, ["127.0.0.1", "10.0.2.2"])}`;
}
