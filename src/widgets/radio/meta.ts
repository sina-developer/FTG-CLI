import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "radio",
  since: "0.1.0",
  description: "Radio group, picked for enums with up to five values.",
  ui: ["RadioGroup", "RadioGroupItem", "Label"],
  match: (field) => (field.type === "enum" && (field.values?.length ?? 0) <= 5 ? 20 : 0),
  empty: "",
  sketch: "( ) option  ( ) option",
};
