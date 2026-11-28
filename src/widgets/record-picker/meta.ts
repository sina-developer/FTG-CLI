import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "record-picker",
  since: "0.12.0",
  description: "One record chosen in a dialog: a button that opens a search box and a list with a second line per record (an email under a name). The same data as lookup, with more room to look.",
  ui: ["Button", "Input"],
  match: () => 0,
  empty: "",
  sketch: "[ Choose…            … ]",
  types: ["string", "integer", "number"],
};
