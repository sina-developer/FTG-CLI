import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "slider",
  since: "0.9.0",
  description: "A number picked by dragging between a lowest and a highest value, taken from the field's minimum and maximum (or `options.min`, `options.max`, `options.step`).",
  ui: [],
  // A number is typed unless the form says otherwise.
  match: () => 0,
  empty: null,
  sketch: "|-----o--------|  40",
  types: ["integer", "number"],
};
