import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "column-resize",
  since: "0.2.0",
  title: "Resize columns",
  description: "Drag a column edge to change its width; double-click to reset it.",
  slot: "behavior",
  group: "Columns",
  default: true,
  sketch: "‖ drag",
};
