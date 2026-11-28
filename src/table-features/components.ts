// One import and one entry per table feature that draws something. Behaviors have no component.
import { Feature as SearchFeature } from "./search/feature";
import { Feature as FiltersFeature } from "./filters/feature";
import { Feature as ColumnSearchFeature } from "./column-search/feature";
import { Feature as ViewFeature } from "./view/feature";
import { Feature as RefreshFeature } from "./refresh/feature";
import { Feature as ExportFeature } from "./export/feature";
import { Feature as BulkActionsFeature } from "./bulk-actions/feature";
import { Feature as PaginationFeature } from "./pagination/feature";
import { Feature as RowCountFeature } from "./row-count/feature";
import { Feature as GroupingFeature } from "./grouping/feature";
import { Feature as TreeFeature } from "./tree/feature";
import { Feature as BatchEditFeature } from "./batch-edit/feature";
import { Feature as PivotFeature } from "./pivot/feature";
import { Feature as CreateFeature } from "./create/feature";
import type { TableFeatureComponent } from "./types";

export const builtinTableFeatures: Record<string, TableFeatureComponent> = {
  search: SearchFeature,
  filters: FiltersFeature,
  "column-search": ColumnSearchFeature,
  view: ViewFeature,
  refresh: RefreshFeature,
  export: ExportFeature,
  "bulk-actions": BulkActionsFeature,
  pagination: PaginationFeature,
  "row-count": RowCountFeature,
  grouping: GroupingFeature,
  tree: TreeFeature,
  "batch-edit": BatchEditFeature,
  pivot: PivotFeature,
  create: CreateFeature,
};
