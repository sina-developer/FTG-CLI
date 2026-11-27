import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "stepper",
  since: "0.9.0",
  description: "A number with a minus and a plus button beside it, for small counts (guests, copies). Steps by `options.step` (1 when not set) and stays within the field's minimum and maximum.",
  ui: ["Input", "Button"],
  match: () => 0,
  empty: null,
  sketch: "[-] [ 1 ] [+]",
  types: ["integer", "number"],
};
