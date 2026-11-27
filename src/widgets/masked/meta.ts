import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "masked",
  since: "0.9.0",
  description: "Text typed into a fixed pattern (a card number, a postal code, a national ID). `options.mask` gives the pattern: # a digit, A a letter, * either, anything else is shown as it is. Sends the characters without the pattern unless `options.send` is \"masked\".",
  ui: ["Input"],
  // The pattern is not in the spec: a form asks for this one by name and gives the mask.
  match: () => 0,
  empty: "",
  sketch: "[ ____-____-____-____  ]",
  types: ["string"],
  requires: ["mask"],
};
