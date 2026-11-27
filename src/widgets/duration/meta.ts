import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "duration",
  since: "0.9.0",
  description: "A length of time typed as hours and minutes. Travels as an ISO 8601 duration (PT1H30M) for a text field, or as a number of minutes, seconds or hours for a number field (`options.unit`).",
  ui: ["Input"],
  match: (field, name) => {
    if (field.type === "string") return field.format === "duration" ? 30 : 0;
    return (field.type === "integer" || field.type === "number") && !field.money && /duration/i.test(name) ? 20 : 0;
  },
  empty: null,
  sketch: "[ 0 ] h  [ 00 ] min",
  types: ["string", "integer", "number"],
  // The name says what the number counts: `durationSeconds`, `durationHours`; minutes otherwise.
  options: (name, field) => (field.type === "string" ? undefined : { unit: /seconds?$/i.test(name) ? "seconds" : /hours?$/i.test(name) ? "hours" : "minutes" }),
};
