import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "jalali-date",
  since: "0.9.0",
  description: "Calendar day typed and picked in the Persian (Jalali) calendar. Travels as a Gregorian YYYY-MM-DD, like the date widget.",
  ui: ["Input", "Button"],
  // The calendar is a choice of the project, not of the field: set `defaultWidgets: { date: "jalali-date" }` in ftg.config.ts, or name it in a form.
  match: () => 0,
  empty: "",
  sketch: "[ 1405/01/31       [#] ]",
  types: ["date", "string"],
};
