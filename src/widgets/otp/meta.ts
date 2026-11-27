import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "otp",
  since: "0.9.0",
  description: "A short code typed one character per box (a verification code). As many boxes as the field's maximum length (six when it has none); digits only unless `options.kind` is \"any\".",
  ui: ["Input"],
  match: (field, name) => (field.type === "string" && /otp|verification_?code|one_?time/i.test(name) && (field.maxLength ?? 6) <= 10 ? 40 : 0),
  empty: "",
  sketch: "[ ][ ][ ][ ][ ][ ]",
  types: ["string"],
};
