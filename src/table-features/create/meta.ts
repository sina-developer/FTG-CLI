import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "create",
  since: "0.11.0",
  title: "New button",
  description: "A button that opens the page for adding a record. Its address is `options.to`.",
  slot: "toolbar-end",
  group: "Toolbar",
  default: true,
  available: (query) => (query.create ? true : "the API has no POST endpoint on the list's path"),
  sketch: "[ + New ]",
};
