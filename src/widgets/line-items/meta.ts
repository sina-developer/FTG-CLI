import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "line-items",
  since: "0.5.0",
  description: "A grid of lines for a list of objects (invoice lines, order items): one row per line, one column per field, with add, remove, computed columns and a totals row.",
  ui: ["Button"],
  match: (field) => (field.type === "array" && field.items?.type === "object" ? 20 : 0),
  empty: [],
  sketch: "| Item | Qty | Price |",
  wide: true,
};
