/** How a duration travels: as ISO 8601 text, or as a number counting one of these. */
export type DurationKind = "iso" | "seconds" | "minutes" | "hours";

export function durationKind(fieldType: string, unit: unknown): DurationKind {
  if (fieldType === "string") return "iso";
  return unit === "seconds" || unit === "hours" ? unit : "minutes";
}

/** An ISO 8601 duration (P1DT2H30M) as minutes, or null when it is not one. Months and years have no fixed length and are refused. */
export function parseIsoDuration(text: string): number | null {
  const match = /^P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text.trim());
  if (!match || text.trim() === "P" || text.trim().endsWith("T")) return null;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => (part === undefined ? 0 : Number(part)));
  return (weeks ?? 0) * 7 * 24 * 60 + (days ?? 0) * 24 * 60 + (hours ?? 0) * 60 + (minutes ?? 0) + (seconds ?? 0) / 60;
}

export function formatIsoDuration(minutes: number): string {
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return `PT${hours > 0 ? `${hours}H` : ""}${rest > 0 || hours === 0 ? `${rest}M` : ""}`;
}

/** A field value as minutes, or null when it holds no duration. */
export function toMinutes(value: unknown, kind: DurationKind): number | null {
  if (kind === "iso") return typeof value === "string" && value !== "" ? parseIsoDuration(value) : null;
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  return kind === "seconds" ? value / 60 : kind === "hours" ? value * 60 : value;
}

/** Minutes as the field keeps them. */
export function fromMinutes(minutes: number, kind: DurationKind): string | number {
  if (kind === "iso") return formatIsoDuration(minutes);
  if (kind === "seconds") return minutes * 60;
  // Hours with the noise of binary fractions cut off (20 minutes is 0.333333, not 0.33333333333333331).
  return kind === "hours" ? Math.round((minutes / 60) * 1e6) / 1e6 : minutes;
}

/** A field value as what the two boxes show. */
export function splitDuration(value: unknown, kind: DurationKind): { hours: string; minutes: string } {
  const total = toMinutes(value, kind);
  if (total === null) return { hours: "", minutes: "" };
  const whole = Math.round(total);
  return { hours: String(Math.floor(whole / 60)), minutes: String(whole % 60) };
}
