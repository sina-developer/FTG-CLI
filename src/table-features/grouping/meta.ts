import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "grouping",
  since: "0.4.0",
  title: "Group rows",
  description: "A \"Group by\" menu on the toolbar. Groups can be opened and closed and show their row count and totals.",
  slot: "toolbar-start",
  group: "Rows",
  default: false,
  // Groups made from one page would look complete and be wrong.
  available: (query) => (query.pagination.style === "none" ? true : "the endpoint returns one page at a time, and groups of a single page would be misleading"),
  conflicts: ["tree"],
  conflictReason: "A table either nests rows under their parents or groups them by a column.",
  sketch: "[ Group by ▾ ]",
};
