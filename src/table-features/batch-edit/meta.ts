import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "batch-edit",
  since: "0.6.0",
  title: "Edit many rows",
  description: "An \"Edit rows\" button turns every row into inputs. Changes are kept across pages, reviewed in one list, and saved together; rows that fail stay marked.",
  slot: "toolbar-end",
  group: "Rows",
  default: false,
  available: (query) => (query.update ? true : "the API has no PUT or PATCH endpoint for one row"),
  conflicts: ["row-edit"],
  conflictReason: "A table edits one row at a time with a pencil, or many rows at once with one save.",
  sketch: "[ Edit rows ]",
};
