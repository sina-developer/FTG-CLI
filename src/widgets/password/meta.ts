import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "password",
  since: "0.1.0",
  description: "Masked secret input.",
  ui: ["Input"],
  match: (field) => (field.type === "string" && field.format === "password" ? 50 : 0),
  empty: "",
  sketch: "[ ********             ]",
};
