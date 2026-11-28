import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "date-range",
  since: "0.12.0",
  description: "Two days as one control, from and to. It sits on the field of the first day; `options.end` names the field of the last day, which keeps a `hidden` view of its own so it is still sent.",
  ui: ["Input"],
  match: () => 0,
  empty: "",
  sketch: "[ 2026-01-01 – 01-31 ]",
  types: ["date", "string"],
  requires: ["end"],
  fields: (view) => (typeof view.options?.end === "string" ? [view.options.end] : []),
};
