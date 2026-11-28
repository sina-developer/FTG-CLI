import { listLabels } from "../../table/cells";
import type { ColumnView } from "../../core/table-types";
import type { TableFeatureProps, TableRow, TableRuntime } from "../types";

function read(row: TableRow, column: ColumnView): unknown {
  let current: unknown = row;
  for (const part of (column.path ?? column.name).split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as TableRow)[part];
  }
  return current;
}

/** The value as a spreadsheet should get it: labels for choices, major units for money, plain text otherwise. */
function exportValue(runtime: TableRuntime, row: TableRow, column: ColumnView): string {
  // What the user may not see on screen does not leave in a file either.
  if (!runtime.canSeeCell(row, column)) return "";
  const value = read(row, column);
  if (value === null || value === undefined) return "";
  // A list leaves as the names on screen, not as JSON.
  if (Array.isArray(value)) return listLabels(value, column, runtime.t).join(", ");
  const choice = column.choices?.find((entry) => entry.value === String(value));
  if (choice) return runtime.t(choice.label);
  if (typeof value === "boolean") return runtime.t(value ? "ftg.table.yes" : "ftg.table.no");
  const money = runtime.table.model.fields[column.name]?.money;
  if (typeof value === "number" && money?.unit === "minor") return String(value / 10 ** money.exponent);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** One CSV cell. A leading =, +, - or @ would run as a formula in a spreadsheet, so it is defused. */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

export function toCsv(runtime: TableRuntime): string {
  const header = runtime.columns.map((column) => csvCell(runtime.t(column.header))).join(",");
  const lines = runtime.rows.map((row) => runtime.columns.map((column) => csvCell(exportValue(runtime, row, column))).join(","));
  return [header, ...lines].join("\r\n");
}

export function Feature({ runtime, options }: TableFeatureProps) {
  const { ui, t } = runtime;
  // Only what is loaded can be exported here; say so when that is not the whole list.
  const partial = !runtime.inBrowser && runtime.total !== undefined && runtime.rows.length < runtime.total;
  const download = () => {
    // The byte order mark makes spreadsheet apps read the file as UTF-8.
    const blob = new Blob(["\ufeff" + toCsv(runtime)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (typeof options.filename === "string" ? options.filename : runtime.table.id) + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <ui.Button type="button" variant="outline" size="sm" disabled={runtime.rows.length === 0} onClick={download}>
      {t(partial ? "ftg.table.exportPage" : "ftg.table.export")}
    </ui.Button>
  );
}
