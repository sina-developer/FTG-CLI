import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "number",
  since: "0.1.0",
  description: "Integer or decimal number. Accepts Persian and Arabic digits.",
  ui: ["Input"],
  match: (field) => (field.type === "integer" || field.type === "number" ? 10 : 0),
  empty: null,
  sketch: "[ 0                    ]",
};
