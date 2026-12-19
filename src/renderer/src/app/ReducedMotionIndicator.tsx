import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { onReducedMotionChange, prefersReducedMotion } from "../character/reducedMotion";
import { Badge, MicroLabel } from "../design";
import { type Desktop, thisDesktop } from "../design/core/desktop";
import { usePopoverPresence } from "../design/motion";

/**
 * The panel's words, one owner: what the OS setting changes in this app,
 * each worded from the catalog when it is read.
 */
export const REDUCED_MOTION_COPY = {
  get label() {
    return m.shellReducedMotionLabel();
  },
  get headline() {
    return m.shellReducedMotionHeadline();
  },
  get points() {
    return [
      { subject: m.shellReducedMotionMateSubject(), text: m.shellReducedMotionMateText() },
      { subject: m.shellReducedMotionCrewSubject(), text: m.shellReducedMotionCrewText() },
      {
        subject: m.shellReducedMotionWaveformSubject(),
        text: m.shellReducedMotionWaveformText(),
      },
      {
        subject: m.shellReducedMotionInterfaceSubject(),
        text: m.shellReducedMotionInterfaceText(),
      },
    ] as const;
  },
  /**
   * Where to change it on this desktop. A Mac names the page its own macOS
   * keeps Reduce motion on, as Apple's guide does for each version:
   * Accessibility › Motion from macOS 26, Accessibility › Display in System
   * Settings on 13 to 15, and in System Preferences on 12. macOS went from
   * 15 to 26, so every version after 15 is Motion's, and a Mac whose version
   * is unknown gets the newest page. Another desktop's settings differ by
   * desktop, so it gets one general line.
   */
  changeOn(desktop: Pick<Desktop, "mac" | "macVersion">): string {
    if (!desktop.mac) return m.shellReducedMotionChangeLinux();
    const version = desktop.macVersion;
    if (version === null || version > 15) return m.shellReducedMotionChangeMac();
    if (version >= 13) return m.shellReducedMotionChangeMacDisplay();
    return m.shellReducedMotionChangeMacPreferences();
  },
};

function useReducedMotion(): boolean {
  return useSyncExternalStore(onReducedMotionChange, prefersReducedMotion);
}

/**
 * Says the Mac's Reduce motion setting is on, beside the settings button, so
 * a still Firstmate reads as a setting and not a fault. Hover or focus opens
 * the panel; a click keeps it open until a click elsewhere or Esc. Shows
 * nothing when the setting is off.
 */
export function ReducedMotionIndicator() {
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  // The button unsets every style of its own, so it draws its focus ring itself.
  const [ring, setRing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  // Grows from the badge like every popover; the setting that shows it makes that a cut.
  const drawn = usePopoverPresence(open, panelRef, buttonRef);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setPinned(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!reduced) return null;

  const noDrag = { WebkitAppRegion: "no-drag" } as React.CSSProperties;
  const leave = () => {
    if (!pinned) setOpen(false);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover only mirrors the button's own focus, which is the keyboard path
    <div
      ref={rootRef}
      data-reduced-motion-indicator
      style={{ position: "relative", ...noDrag }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={leave}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-describedby={open ? panelId : undefined}
        aria-expanded={open}
        onFocus={(event) => {
          setRing(event.currentTarget.matches(":focus-visible"));
          setOpen(true);
        }}
        onBlur={() => {
          setRing(false);
          leave();
        }}
        onClick={() => {
          setPinned(true);
          setOpen(true);
        }}
        style={{
          all: "unset",
          cursor: "default",
          borderRadius: "var(--radius-s)",
          boxShadow: ring ? "var(--focus-ring)" : undefined,
          ...noDrag,
        }}
      >
        <Badge tone="warn" dot>
          {REDUCED_MOTION_COPY.label}
        </Badge>
      </button>
      {drawn && <ReducedMotionPanel ref={panelRef} id={panelId} />}
    </div>
  );
}

/** The open panel, in the update panel's style, right-aligned under the badge. */
export function ReducedMotionPanel({ id, ref }: { id?: string; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      id={id}
      role="tooltip"
      data-reduced-motion-panel
      style={{
        position: "absolute",
        top: "calc(100% + 8px)",
        right: 0,
        width: 340,
        background: "var(--bg-2)",
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
        boxShadow: "var(--shadow-2)",
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        zIndex: 20,
      }}
    >
      <MicroLabel>{REDUCED_MOTION_COPY.label}</MicroLabel>
      <div style={{ fontSize: "var(--text-base)", color: "var(--fg-1)", fontWeight: 500 }}>
        {REDUCED_MOTION_COPY.headline}
      </div>
      <ul
        style={{
          margin: 0,
          paddingInlineStart: 16,
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-1)",
          fontSize: "var(--text-sm)",
          color: "var(--fg-2)",
        }}
      >
        {REDUCED_MOTION_COPY.points.map((point) => (
          <li key={point.subject}>
            <span style={{ color: "var(--fg-1)", fontWeight: 500 }}>{point.subject}</span>{" "}
            {point.text}
          </li>
        ))}
      </ul>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}>
        {REDUCED_MOTION_COPY.changeOn(thisDesktop())}
      </div>
    </div>
  );
}
