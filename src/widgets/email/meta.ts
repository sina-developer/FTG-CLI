import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "email",
  since: "0.1.0",
  description: "Email address.",
  ui: ["Input"],
  match: (field) => (field.type === "string" && field.format === "email" ? 50 : 0),
  empty: "",
  sketch: "[ name@example.com     ]",
  transforms: (name) => ({ toWrite: [{ kind: "normalizeText", field: name }] }),
};
