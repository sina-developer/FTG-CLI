import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "checkbox-group",
  since: "0.9.0",
  description: "Several choices from a short list, all visible as checkboxes. Picked for a list of an enum with up to five values.",
  ui: ["Label"],
  match: (field) => (field.type === "array" && !field.relation && field.items?.type === "enum" && (field.items.values?.length ?? 0) <= 5 ? 45 : 0),
  empty: [],
  sketch: "[x] option  [ ] option",
  types: ["array"],
};
