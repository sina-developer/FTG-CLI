import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "segmented",
  since: "0.9.0",
  description: "One choice from a few, shown as a row of joined buttons. An alternative to radio buttons for two to four short choices.",
  ui: [],
  // Radio buttons stay the default for a short enum: a form asks for this one by name.
  match: () => 0,
  empty: "",
  sketch: "[ one | two | three ]",
  types: ["enum", "string", "integer", "number"],
};
