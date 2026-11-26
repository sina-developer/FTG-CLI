import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "money",
  since: "0.1.0",
  description: "Amount in major units with the currency beside it. Minor units on the wire when the field says so.",
  ui: ["Input"],
  match: (field) => (field.money ? 50 : 0),
  empty: null,
  sketch: "[ 0                CUR ]",
  transforms: (name, field) =>
    field.money?.unit === "minor" && field.money.exponent > 0
      ? {
          toForm: [{ kind: "moneyUnits", field: name, exponent: field.money.exponent }],
          toWrite: [{ kind: "moneyUnits", field: name, exponent: field.money.exponent }],
        }
      : {},
};
