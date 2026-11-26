import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "switch",
  since: "0.1.0",
  description: "On/off toggle for booleans.",
  ui: ["Switch"],
  match: (field) => (field.type === "boolean" ? 10 : 0),
  empty: false,
  sketch: "(o  ) off / on",
};
