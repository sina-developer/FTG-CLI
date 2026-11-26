import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "column-pin",
  since: "0.2.0",
  title: "Pin columns",
  description: "Keep a column in place while the rest scroll sideways.",
  slot: "behavior",
  group: "Columns",
  default: true,
  sketch: "pin",
};
