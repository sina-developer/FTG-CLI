import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "pivot",
  since: "0.6.0",
  title: "Pivot view",
  description: "A \"Pivot\" button turns the list into a summary: one column down the side, one across the top, and a total or a count in every cell.",
  slot: "toolbar-start",
  group: "Rows",
  default: false,
  // A summary of one page would look like a summary of everything.
  available: (query) => (query.pagination.style === "none" ? true : "the endpoint returns one page at a time, and a summary of a single page would be misleading"),
  conflicts: ["tree"],
  conflictReason: "A pivot summarizes a flat list; rows nested under their parents cannot be pivoted.",
  sketch: "[ Pivot ]",
};
