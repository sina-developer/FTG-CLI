import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "virtual-scroll",
  since: "0.2.0",
  title: "Virtual scrolling",
  description: "One long scrolling list instead of pages. Only the rows in view are drawn, so tens of thousands stay fast; a paged API is loaded as you scroll.",
  slot: "behavior",
  group: "Rows",
  default: false,
  conflicts: ["pagination"],
  sketch: "↕ scroll",
};
