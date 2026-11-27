import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "transfer-list",
  since: "0.9.0",
  description: "Two lists side by side, what is available and what is chosen. A click moves an item across. For assigning many items (roles to a user).",
  ui: ["Button"],
  // Never picked on its own: a form asks for it by name.
  match: () => 0,
  empty: [],
  sketch: "[ available ][ chosen ]",
  wide: true,
  types: ["array"],
};
