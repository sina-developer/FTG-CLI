import type { TableDef } from "../core/table-types";

/** The value of a pivot that counts rows instead of adding up a column. */
export const COUNT = "#count";

/**
 * What a pivot shows: the column down the side, the one across the top, and what is in the
 * cells. Either side can name several columns, joined by commas (`region,channel`): every
 * combination of their values is then a line or a column of its own.
 */
export type PivotChoice = { rows: string; columns: string; value: string };

/** The columns one side of a pivot names. */
export const pivotColumns = (side: string): string[] => [...new Set(side.split(",").filter(Boolean))];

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
  // One column or several per side: a list, or names joined by commas.
  const side = (value: unknown, allowed: string[]) => {
    const names = (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : []).filter((name): name is string => typeof name === "string" && allowed.includes(name));
    return names.length > 0 ? [...new Set(names)].join(",") : undefined;
  };
  const rows = side(options.rows, dimensions) ?? dimensions[0];
  const taken = pivotColumns(rows ?? "");
  const columns = side(options.columns, dimensions.filter((name) => !taken.includes(name))) ?? dimensions.find((name) => !taken.includes(name));
  const measures = table.columns.filter((column) => column.aggregate).map((column) => column.name);
  const value = named(options.value, [...measures, COUNT]) ?? measures[0] ?? COUNT;
  return rows && columns ? { rows, columns, value } : undefined;
}
