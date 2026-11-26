import type { TableDef } from "../core/table-types";

/** The value of a pivot that counts rows instead of adding up a column. */
export const COUNT = "#count";

/** What a pivot shows: one column down the side, one across the top, and what is in the cells. */
export type PivotChoice = { rows: string; columns: string; value: string };

/** A pivot as one piece of text, for the URL: `rows~columns~value`. "" is no pivot. */
export function formatPivot(choice: PivotChoice): string {
  return `${choice.rows}~${choice.columns}~${choice.value}`;
}

export function parsePivot(text: string): PivotChoice | undefined {
  const [rows, columns, value, ...rest] = text.split("~");
  return rows && columns && value && rest.length === 0 ? { rows, columns, value } : undefined;
}

/**
 * The pivot a table opens with when its button is pressed: what the feature's options name, or
 * the first two columns that can be grouped by and the first column that has a total.
 */
export function defaultPivot(table: TableDef): PivotChoice | undefined {
  const options = table.features.find((feature) => feature.name === "pivot")?.options ?? {};
  const dimensions = table.columns.filter((column) => column.groupable).map((column) => column.name);
  const named = (value: unknown, allowed: string[]) => (typeof value === "string" && allowed.includes(value) ? value : undefined);
  const rows = named(options.rows, dimensions) ?? dimensions[0];
  const columns = named(options.columns, dimensions.filter((name) => name !== rows)) ?? dimensions.find((name) => name !== rows);
  const measures = table.columns.filter((column) => column.aggregate).map((column) => column.name);
  const value = named(options.value, [...measures, COUNT]) ?? measures[0] ?? COUNT;
  return rows && columns ? { rows, columns, value } : undefined;
}
