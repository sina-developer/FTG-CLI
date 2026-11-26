import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "bulk-actions",
  since: "0.2.0",
  title: "Bulk actions bar",
  description: "Shows what can be done with the selected rows, for example delete them.",
  slot: "above",
  group: "Rows",
  default: true,
  sketch: "3 selected  [ Delete ]",
};
