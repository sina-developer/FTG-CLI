import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "slug",
  since: "0.9.0",
  description: "The part of an address that names a record (my-first-post). Lower-cased while typing, with spaces turned into dashes and symbols dropped.",
  ui: ["Input"],
  match: (field, name) => (field.type === "string" && /^slug$|Slug$/.test(name) ? 30 : 0),
  empty: "",
  sketch: "[ my-first-post        ]",
  types: ["string"],
};
