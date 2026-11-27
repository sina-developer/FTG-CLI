import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "month",
  since: "0.9.0",
  description: "A month of a year (a billing period, a report month): a month dropdown and a year. Travels as YYYY-MM.",
  ui: ["Input", "Select", "SelectTrigger", "SelectValue", "SelectContent", "SelectItem"],
  match: (field) => (field.type === "string" && (field.format === "month" || field.format === "year-month") ? 30 : 0),
  empty: "",
  sketch: "[ Month    v ][ YYYY  ]",
  types: ["string"],
};
