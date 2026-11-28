// One import and one array entry per table feature. `npm run table-feature:new <name>` adds both.
import { meta as searchMeta } from "./search/meta";
import { meta as filtersMeta } from "./filters/meta";
import { meta as columnSearchMeta } from "./column-search/meta";
import { meta as viewMeta } from "./view/meta";
import { meta as refreshMeta } from "./refresh/meta";
import { meta as exportMeta } from "./export/meta";
import { meta as columnResizeMeta } from "./column-resize/meta";
import { meta as columnReorderMeta } from "./column-reorder/meta";
import { meta as columnPinMeta } from "./column-pin/meta";
import { meta as rowSelectionMeta } from "./row-selection/meta";
import { meta as bulkActionsMeta } from "./bulk-actions/meta";
import { meta as virtualScrollMeta } from "./virtual-scroll/meta";
import { meta as paginationMeta } from "./pagination/meta";
import { meta as rowCountMeta } from "./row-count/meta";
import { meta as groupingMeta } from "./grouping/meta";
import { meta as treeMeta } from "./tree/meta";
import { meta as rowExpandMeta } from "./row-expand/meta";
import { meta as totalsMeta } from "./totals/meta";
import { meta as rowEditMeta } from "./row-edit/meta";
import { meta as batchEditMeta } from "./batch-edit/meta";
import { meta as pivotMeta } from "./pivot/meta";
import { meta as createMeta } from "./create/meta";
import type { TableFeatureMeta } from "./types";

/** The order here is the order of the CLI's feature picker and the default drawing order. */
export const tableFeatureMetas: TableFeatureMeta[] = [
  searchMeta,
  filtersMeta,
  columnSearchMeta,
  viewMeta,
  refreshMeta,
  exportMeta,
  columnResizeMeta,
  columnReorderMeta,
  columnPinMeta,
  rowSelectionMeta,
  bulkActionsMeta,
  virtualScrollMeta,
  groupingMeta,
  treeMeta,
  pivotMeta,
  rowExpandMeta,
  rowEditMeta,
  batchEditMeta,
  paginationMeta,
  rowCountMeta,
  totalsMeta,
  createMeta,
];

export const tableFeatureMetaByName: Record<string, TableFeatureMeta> = Object.fromEntries(
  tableFeatureMetas.map((meta) => [meta.name, meta]),
);
