import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "key-value",
  since: "0.9.0",
  description: "Free pairs of a name and a value (labels, metadata, settings), with add and remove. For an object whose keys are not fixed by the API.",
  ui: ["Input", "Button"],
  // An object with no fields of its own and `additionalProperties` in the spec.
  match: (field) => (field.type === "object" && field.additional !== undefined && Object.keys(field.fields ?? {}).length === 0 ? 20 : 0),
  empty: {},
  sketch: "[ key ][ value ] x  +",
  wide: true,
  types: ["object"],
};
