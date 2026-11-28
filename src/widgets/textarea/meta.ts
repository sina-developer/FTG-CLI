import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "textarea",
  since: "0.1.0",
  description: "Multi-line text, picked for plain text longer than 255 characters. Text with a format (a web address, an email) keeps the input of that format, however long it may be.",
  ui: ["Textarea"],
  // A format says what the text is; length alone only says it may be long.
  match: (field) => (field.type === "string" && !field.format && (field.maxLength ?? 0) > 255 ? 30 : 0),
  empty: "",
  sketch: "[ text ...             ]",
  wide: true,
  transforms: (name) => ({ toWrite: [{ kind: "normalizeText", field: name }] }),
};
