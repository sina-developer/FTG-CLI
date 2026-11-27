import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "rating",
  since: "0.9.0",
  description: "A whole number given as stars, up to the field's maximum (five when it has none). Choosing the same star again clears it.",
  ui: [],
  match: (field, name) => (field.type === "integer" && /^(rating|stars)$/i.test(name) && (field.maximum ?? 5) <= 10 ? 30 : 0),
  empty: null,
  sketch: "* * * - -",
  types: ["integer", "number"],
};
