import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "row-count",
  since: "0.2.0",
  title: "Row count",
  description: "How many rows there are, and how many are loaded so far when scrolling a paged API.",
  slot: "footer",
  group: "Footer",
  default: false,
  sketch: "10,000 rows",
};
