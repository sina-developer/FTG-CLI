import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "search",
  since: "0.2.0",
  title: "Search box",
  description: "One box that searches the whole list.",
  slot: "toolbar-start",
  group: "Toolbar",
  default: true,
  available: (query) => (query.search || query.pagination.style === "none" ? true : "the endpoint has no search parameter"),
  sketch: "[ Search…        ]",
};
