import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "url",
  since: "0.9.0",
  description: "A web address. Typed left to right in any language, with the phone keyboard for addresses.",
  ui: ["Input"],
  match: (field) => (field.type === "string" && (field.format === "uri" || field.format === "url") ? 20 : 0),
  empty: "",
  sketch: "[ https://             ]",
  types: ["string"],
};
