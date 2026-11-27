import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "multi-select",
  since: "0.9.0",
  description: "Several choices from a list, shown as chips with a dropdown to add more. For a list of enum values or of related IDs.",
  ui: ["Select", "SelectTrigger", "SelectValue", "SelectContent", "SelectItem"],
  // A list of related records, or of an enum too long to show as checkboxes.
  match: (field) => (field.type === "array" && (field.relation || field.items?.type === "enum") ? 40 : 0),
  empty: [],
  sketch: "[ a x ][ b x ] [ Add v ]",
  types: ["array"],
};
