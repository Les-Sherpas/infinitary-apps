import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REDUCED_MOTION_COPY, ReducedMotionPanel } from "./ReducedMotionIndicator";

/**
 * The reduced motion panel names what the Mac's setting changes here, and
 * where to change it. The words are the captain-approved copy (FI3-646); the
 * place on a Mac is the page Apple's Mac User Guide names for that macOS
 * version (#1936: macOS 26 moved Reduce motion to Accessibility › Motion).
 */
describe("ReducedMotionPanel", () => {
  const text = renderToStaticMarkup(<ReducedMotionPanel />)
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

  it("says the Mac causes it and that Firstmate holds still", () => {
    expect(text).toContain(
      "Your computer is set to reduce motion, so your first mate holds still.",
    );
  });

  it("covers the Firstmate, the crew, the voice waveform and the interface", () => {
    expect(REDUCED_MOTION_COPY.points.map((p) => p.subject)).toEqual([
      "Your first mate",
      "Crewmates",
      "The voice waveform",
      "Cards, panels and Settings",
    ]);
    for (const point of REDUCED_MOTION_COPY.points) {
      expect(text).toContain(`${point.subject} ${point.text}`);
    }
  });

  it("points a Mac on macOS 26 or later to Accessibility › Motion", () => {
    for (const macVersion of [26, 27]) {
      expect(REDUCED_MOTION_COPY.changeOn({ mac: true, macVersion })).toBe(
        "To change it, open System Settings › Accessibility › Motion › Reduce motion.",
      );
    }
  });

  it("points a Mac on macOS 13 to 15 to Accessibility › Display", () => {
    for (const macVersion of [13, 14, 15]) {
      expect(REDUCED_MOTION_COPY.changeOn({ mac: true, macVersion })).toBe(
        "To change it, open System Settings › Accessibility › Display › Reduce motion.",
      );
    }
  });

  it("points a Mac on macOS 12 to System Preferences, as that version names it", () => {
    expect(REDUCED_MOTION_COPY.changeOn({ mac: true, macVersion: 12 })).toBe(
      "To change it, open System Preferences › Accessibility › Display › Reduce motion.",
    );
  });

  it("points another desktop to its own accessibility settings", () => {
    expect(REDUCED_MOTION_COPY.changeOn({ mac: false, macVersion: null })).toBe(
      "To change it, turn animations back on in your desktop's accessibility settings.",
    );
  });
});
