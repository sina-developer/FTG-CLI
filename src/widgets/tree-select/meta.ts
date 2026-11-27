import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "tree-select",
  since: "0.9.0",
  description: "One choice from a hierarchy (a ledger account, a department): a dropdown whose items are indented under their parent. The data source returns each option with the `parent` it sits under.",
  ui: ["Select", "SelectTrigger", "SelectValue", "SelectContent", "SelectItem"],
  // Whether a relation is a hierarchy is not in the write shape: a form asks for this one by name.
  match: () => 0,
  empty: "",
  sketch: "[ Parent / Child     v ]",
  types: ["string", "integer", "number", "enum"],
};
