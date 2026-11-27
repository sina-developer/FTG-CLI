import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "repeater",
  since: "0.9.0",
  description: "A list of objects drawn as cards, one small form per item (contacts, addresses), with add and remove. The same data as line-items, for items with too many or too wide fields for a grid.",
  ui: ["Button", "Label"],
  // A grid of lines stays the default for a list of objects: a form asks for cards by name.
  match: () => 0,
  empty: [],
  sketch: "[ Item 1 ][ Item 2 ] +",
  wide: true,
  types: ["array"],
};
