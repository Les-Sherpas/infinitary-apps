/**
 * Relative age of a feed timestamp, as the activity trail and the
 * collapsed Activity panel print it: now / 3m / 2h / 1d. Its own module,
 * so the panel library (`@infinitary/ui`) exports it without the feed's
 * authoring.
 */
export function feedRelativeAge(at: number, now = Date.now()): string {
  const age = relativeAge(at, now);
  return age.unit === "now" ? "now" : `${age.count}${age.unit}`;
}

/** `feedRelativeAge` as its unit and count, for a reader that words them itself. */
export function relativeAge(
  at: number,
  now = Date.now(),
): { unit: "now" } | { unit: "m" | "h" | "d"; count: number } {
  const seconds = Math.max(0, Math.floor((now - at) / 1_000));
  if (seconds < 60) return { unit: "now" };
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return { unit: "m", count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: "h", count: hours };
  return { unit: "d", count: Math.floor(hours / 24) };
}
