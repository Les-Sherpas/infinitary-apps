import type { Core } from "@core/index";

/**
 * INF-16998's approved plan: a finger dragged sideways on a Before and After pair moves its line, and one dragged
 * up or down scrolls the card. The pair has words under it so the card is taller than the screen, and the card's
 * own script writes where the line stands as words, which each phone reads from the page.
 */
export async function raiseCompareCard(
  core: Core,
  clearPhoneCards: (core: Core) => Promise<void>,
): Promise<{ title: string; pair: string; line: string }> {
  await clearPhoneCards(core);
  const title = "Compare the harbour charts";
  const chart = (fill: string) =>
    `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='300'%3E%3Crect width='600' height='300' fill='%23${fill}'/%3E%3C/svg%3E`;
  const words = Array.from(
    { length: 24 },
    (_, line) =>
      `<p>Note ${line + 1} on the chart: the north basin's soundings moved after the dredging, and the buoys moved with them.</p>`,
  ).join("");
  core.services.supervisor.addFirstmateCard({
    id: "phone-compare",
    title,
    body: `<p>The harbour chart before and after the dredging.</p>
      <figure data-inf-compare><img alt="Chart before" src="${chart("2a8fbd")}"><img alt="Chart after" src="${chart("bd8f2a")}"><figcaption>The harbour chart</figcaption></figure>
      <p id="line-at">Line at 50</p>${words}<script>
      new MutationObserver(function () {
        const stage = document.querySelector("[role=slider]");
        if (stage) document.getElementById("line-at").textContent = "Line at " + stage.getAttribute("aria-valuenow");
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-valuenow"] });
      </script>`,
    actions: [{ id: "seen", label: "Got it", default: true }],
  });
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  core.services.supervisor.cards.flushBroadcast();
  return { title, pair: "The harbour chart: Before and After", line: "Line at 50" };
}
