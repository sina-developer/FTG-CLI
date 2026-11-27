import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "color",
  since: "0.9.0",
  description: "A colour, picked from the browser's colour picker or typed. Travels as #rrggbb.",
  ui: ["Input"],
  match: (field, name) => (field.type === "string" && (field.format === "color" || (/colou?r$/i.test(name) && (field.maxLength === 7 || (field.pattern ?? "").includes("#")))) ? 30 : 0),
  empty: "",
  sketch: "[#] [ #000000         ]",
  types: ["string"],
};
