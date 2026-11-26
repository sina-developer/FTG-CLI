import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "view",
  since: "0.2.0",
  title: "View menu",
  description: "Show and hide columns, switch to compact rows, and reset the layout.",
  slot: "toolbar-end",
  group: "Toolbar",
  default: true,
  sketch: "[ View ▾ ]",
};
