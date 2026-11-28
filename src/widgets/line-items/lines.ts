import type { FieldDef, LineColumnView } from "../../core/types";

export type Line = Record<string, unknown>;

/** The value of a computed column for one line, or undefined while a number it needs is missing. */
export function computeValue(column: LineColumnView, line: Line): number | undefined {
  if (!column.compute) return undefined;
  const numbers = column.compute.of.map((name) => line[name]);
  if (numbers.some((value) => typeof value !== "number" || Number.isNaN(value))) return undefined;
  const values = numbers as number[];
  if (values.length === 0) return undefined;
  const result = column.compute.kind === "product" ? values.reduce((product, value) => product * value, 1) : values.reduce((sum, value) => sum + value, 0);
  // Prices times quantities must not show the binary noise of floating point (0.1 × 3).
  return Math.round(result * 1e6) / 1e6;
}

/** A line with its computed columns filled in, for the ones that are fields of the line and so are sent. */
export function withComputed(columns: LineColumnView[], fields: Record<string, FieldDef>, line: Line): Line {
  let next = line;
  for (const column of columns) {
    if (!column.compute || !(column.name in fields)) continue;
    const value = computeValue(column, next);
    if (next[column.name] !== value) next = { ...next, [column.name]: value ?? null };
  }
  return next;
}

/** The list with one line moved to another place. */
export function moveLine<T>(lines: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= lines.length || to >= lines.length) return lines;
  const next = [...lines];
  const [line] = next.splice(from, 1);
  next.splice(to, 0, line as T);
  return next;
}

/** What one column holds on one line: the computed value, or what was typed. */
export function cellValue(column: LineColumnView, line: Line): unknown {
  return column.compute ? computeValue(column, line) : line[column.name];
}

/** A column's total over every line. Lines without a number in it are skipped. */
export function columnTotal(column: LineColumnView, lines: Line[]): number | undefined {
  const values = lines.map((line) => cellValue(column, line)).filter((value): value is number => typeof value === "number" && !Number.isNaN(value));
  const kind = column.aggregate;
  if (!kind) return undefined;
  if (kind === "count") return lines.filter((line) => cellValue(column, line) !== undefined && cellValue(column, line) !== null && cellValue(column, line) !== "").length;
  if (values.length === 0) return undefined;
  if (kind === "min") return Math.min(...values);
  if (kind === "max") return Math.max(...values);
  const sum = values.reduce((total, value) => total + value, 0);
  return Math.round((kind === "avg" ? sum / values.length : sum) * 1e6) / 1e6;
}

/** The money hint that says how a column's numbers are written: its own, or that of a column it is computed from. */
export function moneyOf(column: LineColumnView, fields: Record<string, FieldDef>): FieldDef["money"] {
  return fields[column.name]?.money ?? column.compute?.of.map((name) => fields[name]?.money).find(Boolean);
}

/** A number as the grid shows it. In the form, amounts are in major units whatever the API uses. */
export function formatNumber(value: number, money: FieldDef["money"], locale: string): string {
  try {
    if (money?.currency) return new Intl.NumberFormat(locale, { style: "currency", currency: money.currency }).format(value);
    if (money) return new Intl.NumberFormat(locale, { minimumFractionDigits: money.exponent, maximumFractionDigits: money.exponent }).format(value);
  } catch {
    // An unknown currency code: fall through to the plain number.
  }
  return new Intl.NumberFormat(locale).format(value);
}
