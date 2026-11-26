import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "pagination",
  since: "0.2.0",
  title: "Pagination",
  description: "Rows per page, the range shown and previous/next.",
  slot: "footer",
  group: "Footer",
  default: true,
  conflicts: ["virtual-scroll"],
  sketch: "Rows per page [20 ▾]   1–20 of 135   ‹ ›",
};
