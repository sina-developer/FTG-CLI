import type { WidgetMeta } from "../types";

/** A share kept as a fraction: nothing above 1 is allowed, so 15% is 0.15 on the wire. */
const fraction = (maximum: number | undefined) => maximum !== undefined && maximum > 0 && maximum <= 1;

export const meta: WidgetMeta = {
  name: "percent",
  since: "0.9.0",
  description: "A number typed as a percentage, with the sign beside it. A field that allows nothing above 1 keeps a fraction: 15 is typed, 0.15 is sent.",
  ui: ["Input"],
  match: (field, name) => ((field.type === "integer" || field.type === "number") && !field.money && /percent|pct$/i.test(name) ? 30 : 0),
  empty: null,
  sketch: "[ 0                  % ]",
  types: ["integer", "number"],
  transforms: (name, field) =>
    fraction(field.maximum)
      ? {
          toForm: [{ kind: "scale", field: name, by: 100 }],
          toWrite: [{ kind: "scale", field: name, by: 100 }],
        }
      : {},
};
