import { contrast } from "@shared/colorThemes";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Button } from "../../src/renderer/src/design/core/Button";
import "../../src/renderer/src/design/tokens/colors.css";

/**
 * Words on an accent-filled control read at least 4.5:1 against its fill
 * (docs/themes.md, "Words on the accent"), and a primary button under the
 * pointer is still one: its hover fill holds the same floor in Dark and in
 * Light, read from the real button and the window's own color sheet.
 */

const LABEL = "Approve and build";

/** `#rrggbb` of a computed `rgb(r, g, b)`. */
const hex = (rgb: string) =>
  `#${(rgb.match(/\d+/g) ?? [])
    .slice(0, 3)
    .map((v) => Number(v).toString(16).padStart(2, "0"))
    .join("")}`;

test("a hovered primary button keeps its words at least 4.5:1 on its fill in Dark and Light", async () => {
  for (const base of ["dark", "light"] as const) {
    const host = document.createElement("div");
    if (base === "light") host.setAttribute("data-theme", "light");
    document.body.append(host);
    const root = createRoot(host);
    root.render(<Button variant="primary">{LABEL}</Button>);
    const button = page.getByRole("button", { name: LABEL });
    await expect.element(button).toBeVisible();
    const element = button.element() as HTMLElement;
    const drawn = () => {
      const style = getComputedStyle(element);
      return { fill: hex(style.backgroundColor), words: hex(style.color) };
    };
    const rest = drawn();

    await userEvent.hover(button);
    // The fill changes over a transition; read it once the transition has ended.
    await expect
      .poll(() => drawn().fill !== rest.fill && element.getAnimations().length === 0, {
        message: `${base}: the hover fill is drawn`,
      })
      .toBe(true);
    const hovered = drawn();
    expect(
      contrast(hovered.fill, hovered.words),
      `${base}: ${hovered.words} on ${hovered.fill}`,
    ).toBeGreaterThanOrEqual(4.5);

    await userEvent.unhover(button);
    root.unmount();
    host.remove();
  }
});
