import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "lookup",
  since: "0.12.0",
  description: "One record chosen by searching: a box that asks the API as you type and lists what matches. For a field that points at a record of a long list, where a dropdown would hold one page of it.",
  ui: ["Input"],
  // Picked when the list of those records is paged and can be searched; a short list keeps its dropdown.
  match: (field) => (field.relation?.lookup && !field.relation.many && field.type !== "array" ? 60 : 0),
  empty: "",
  sketch: "[ Type to search…    ⌕ ]",
  types: ["string", "integer", "number"],
};
