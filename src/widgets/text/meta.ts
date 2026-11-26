import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "text",
  since: "0.1.0",
  description: "Single-line text. The fallback for any field without a better match.",
  ui: ["Input"],
  match: (field) => (field.type === "string" ? 10 : 1),
  empty: "",
  sketch: "[ text                 ]",
  transforms: (name, field) => (field.type === "string" ? { toWrite: [{ kind: "normalizeText", field: name }] } : {}),
};
