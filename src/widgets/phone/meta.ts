import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "phone",
  since: "0.1.0",
  description: "Phone number. Persian and Arabic digits are normalized to ASCII on submit.",
  ui: ["Input"],
  match: (field, name) => (field.type === "string" && /phone|mobile|tel$/i.test(name) ? 40 : 0),
  empty: "",
  sketch: "[ +98 912 000 0000     ]",
  transforms: (name) => ({ toWrite: [{ kind: "normalizeDigits", field: name }] }),
};
