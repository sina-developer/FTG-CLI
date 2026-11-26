import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "filters",
  since: "0.2.0",
  title: "Filters",
  description: "A control per filter the API offers, with a button to clear them.",
  slot: "toolbar-start",
  group: "Toolbar",
  default: true,
  available: (query) => (Object.keys(query.filters).length > 0 ? true : "the endpoint declares no filter parameters"),
  sketch: "[ Status ▾ ]",
};
