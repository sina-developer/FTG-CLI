import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "column-reorder",
  since: "0.2.0",
  title: "Reorder columns",
  description: "Move a column left or right from its header menu.",
  slot: "behavior",
  group: "Columns",
  default: true,
  sketch: "⇄ move",
};
