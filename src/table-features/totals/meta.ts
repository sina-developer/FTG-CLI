import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "totals",
  since: "0.4.0",
  title: "Totals row",
  description: "A row at the bottom with each column's total (sum, average, min, max or count). It says so when it covers one page only.",
  slot: "behavior",
  group: "Footer",
  default: false,
  sketch: "Total   12,480.00",
};
