import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "export",
  since: "0.2.0",
  title: "Export to CSV",
  description: "Downloads the rows on screen with the visible columns. On a paged API that is the current page, and the button says so.",
  slot: "toolbar-end",
  group: "Toolbar",
  default: false,
  sketch: "[ Export ]",
};
