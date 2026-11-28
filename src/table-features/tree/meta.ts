import type { TableFeatureMeta } from "../types";
import { detectTree } from "./detect";

export const meta: TableFeatureMeta = {
  name: "tree",
  since: "0.4.0",
  title: "Tree rows",
  description: "Rows nested under their parents, opened and closed with an arrow. For accounts, categories, departments and other lists with levels.",
  slot: "toolbar-start",
  group: "Rows",
  default: false,
  available: (query, context) => {
    // Without the row schema there is nothing to judge by; the table's own options decide.
    if (!context?.model) return true;
    const source = detectTree(context.model, query.rowId);
    // An endpoint that lists the rows under a row is enough: they are loaded when the row is opened.
    if (!source && query.children) return true;
    if (!source) return "the rows have neither a list of children nor a field naming their parent, and the API has no endpoint for the rows under a row";
    if ("parent" in source && query.pagination.style !== "none") return "the rows name their parent, and with a paged endpoint the parent can be on another page";
    return true;
  },
  conflicts: ["grouping"],
  conflictReason: "A table either nests rows under their parents or groups them by a column.",
  sketch: "▾ parent / ▸ child",
};
