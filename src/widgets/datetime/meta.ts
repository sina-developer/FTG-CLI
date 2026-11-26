import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "datetime",
  since: "0.1.0",
  description: "Instant. Typed in local time, sent as UTC ISO 8601.",
  ui: ["Input"],
  match: (field) => (field.type === "datetime" ? 10 : 0),
  empty: "",
  sketch: "[ YYYY-MM-DD  HH:mm    ]",
  transforms: (name) => ({
    toForm: [{ kind: "datetimeUtc", field: name }],
    toWrite: [{ kind: "datetimeUtc", field: name }],
  }),
};
