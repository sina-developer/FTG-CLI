import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "date",
  since: "0.1.0",
  description: "Calendar day, no timezone. Travels as YYYY-MM-DD. Gregorian only; a Jalali picker is a separate widget.",
  ui: ["Input"],
  match: (field) => (field.type === "date" ? 10 : 0),
  empty: "",
  sketch: "[ YYYY-MM-DD           ]",
};
