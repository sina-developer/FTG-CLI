import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "column-search",
  since: "0.2.0",
  title: "Search in a column",
  description: "A search box on the toolbar with a column picker: search everything, or only one column.",
  slot: "toolbar-start",
  group: "Toolbar",
  default: false,
  // In the browser any column can be searched. A paged API can only search a column it has a text filter for.
  available: (query) =>
    query.pagination.style === "none" || Object.values(query.filters).some((filter) => filter.field && filter.type === "string")
      ? true
      : "the endpoint has no text filter for a single column",
  sketch: "[ All columns ▾ ][ Search… ]",
};
