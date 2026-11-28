import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "group",
  since: "0.12.0",
  description: "An object with fields of its own (an address inside a customer), drawn as a small form inside the form: one input per field, listed in the view's `columns`.",
  ui: ["Label"],
  // A reference is an ID with a name, not something to type; a map has no fields of its own.
  match: (field) => (field.type === "object" && !field.relation && Object.keys(field.fields ?? {}).length > 0 ? 20 : 0),
  empty: {},
  sketch: "┌ street · city · zip ┐",
  wide: true,
  types: ["object"],
};
