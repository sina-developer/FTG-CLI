import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "time",
  since: "0.9.0",
  description: "Time of day, no date and no timezone. Travels as HH:mm (HH:mm:ss when the record has seconds).",
  ui: ["Input"],
  match: (field) => (field.type === "string" && (field.format === "time" || field.format === "partial-time") ? 30 : 0),
  empty: "",
  sketch: "[ HH:mm               ]",
  types: ["string"],
};
