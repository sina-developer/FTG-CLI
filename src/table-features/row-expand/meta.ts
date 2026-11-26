import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "row-expand",
  since: "0.4.0",
  title: "Row details",
  description: "A plus sign on each row opens a panel under it: the columns that are hidden, in full, or a component of yours.",
  slot: "behavior",
  group: "Rows",
  default: false,
  sketch: "+ details",
};
