import { MAC_VERSION_ATTRIBUTE, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openWindow } from "./window";

/**
 * #1936: on macOS 26 and later the Reduce motion switch lives under
 * Accessibility › Motion, not Display. The panel names the page for the
 * macOS version the preload marked on the document.
 */
test("a Mac's Reduced motion panel names the page its own macOS keeps the switch on", async () => {
  await commands.emulateReducedMotion("reduce");
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "darwin");
  document.documentElement.setAttribute(MAC_VERSION_ATTRIBUTE, "27");
  await openWindow(fakeBridge(freshHome()));
  const badge = page.getByRole("button", { name: "Reduced motion", exact: true });
  const panel = page.getByRole("tooltip");

  await userEvent.click(badge);
  await expect
    .element(panel)
    .toHaveTextContent(
      "To change it, open System Settings › Accessibility › Motion › Reduce motion.",
    );
  await userEvent.keyboard("{Escape}");
  await expect.element(panel).not.toBeInTheDocument();

  // macOS 15, before the move.
  document.documentElement.setAttribute(MAC_VERSION_ATTRIBUTE, "15");
  await userEvent.click(badge);
  await expect
    .element(panel)
    .toHaveTextContent(
      "To change it, open System Settings › Accessibility › Display › Reduce motion.",
    );
  await userEvent.keyboard("{Escape}");
  await expect.element(panel).not.toBeInTheDocument();
});
