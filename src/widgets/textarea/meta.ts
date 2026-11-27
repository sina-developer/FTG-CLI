import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "textarea",
  since: "0.1.0",
  description: "Multi-line text, picked for strings longer than 255 characters.",
  ui: ["Textarea"],
  match: (field) => (field.type === "string" && (field.maxLength ?? 0) > 255 ? 30 : 0),
  empty: "",
  sketch: "[ text ...             ]",
  wide: true,
  transforms: (name) => ({ toWrite: [{ kind: "normalizeText", field: name }] }),
};
