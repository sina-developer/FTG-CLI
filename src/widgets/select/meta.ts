import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "select",
  since: "0.1.0",
  description: "Dropdown for enums with more than five values and for relations loaded from a data source.",
  ui: ["Select", "SelectTrigger", "SelectValue", "SelectContent", "SelectItem"],
  match: (field) => (field.relation ? 30 : field.type === "enum" ? 10 : 0),
  empty: "",
  sketch: "[ Select...          v ]",
};
