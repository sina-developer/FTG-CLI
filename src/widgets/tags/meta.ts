import type { WidgetMeta } from "../types";

const plain = (type: string | undefined) => type === "string" || type === "integer" || type === "number";

export const meta: WidgetMeta = {
  name: "tags",
  since: "0.9.0",
  description: "A list of free values typed one at a time (keywords, email addresses, codes). Enter or a comma adds one.",
  ui: ["Input"],
  match: (field) => (field.type === "array" && !field.relation && plain(field.items?.type) ? 20 : 0),
  empty: [],
  sketch: "[ a x ][ b x ] [ ...  ]",
  types: ["array"],
};
