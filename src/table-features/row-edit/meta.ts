import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "row-edit",
  since: "0.5.0",
  title: "Edit rows in place",
  description: "A pencil on each row turns its cells into inputs, with the same validation as the form. Enter or the check mark saves the row; Escape cancels.",
  slot: "behavior",
  group: "Rows",
  default: false,
  available: (query) => (query.update ? true : "the API has no PUT or PATCH endpoint for one row"),
  conflicts: ["batch-edit"],
  conflictReason: "A table edits one row at a time with a pencil, or many rows at once with one save.",
  sketch: "✎ edit in place",
};
