import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "hidden",
  since: "0.1.0",
  description: "Kept in form state and sent with the payload, never drawn. For server-owned values such as version.",
  ui: [],
  match: (field, name) => (field.readOnly || ["id", "version", "createdAt", "updatedAt"].includes(name) ? 100 : 0),
  empty: null,
  sketch: "",
  hidden: true,
};
