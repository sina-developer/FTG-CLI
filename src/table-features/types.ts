import type { ComponentType } from "react";
import type { ColumnView, QueryDef, RowAction, TableDef } from "../core/table-types";
import type { ModelDef } from "../core/types";
import type { FtgTableUiContract, FtgUiContract } from "../core/ui-contract";
import type { Translate } from "../widgets/types";

/**
 * Where a feature is drawn:
 * - `toolbar-start` / `toolbar-end`: the bar above the table.
 * - `above`: a full-width bar between the toolbar and the table.
 * - `header-row`: one extra header row, drawn once per column.
 * - `footer`: below the table.
 * - `behavior`: nothing of its own; it switches on something the table does.
 */
export type TableFeatureSlot = "toolbar-start" | "toolbar-end" | "above" | "header-row" | "footer" | "behavior";

/**
 * The data half of a table feature: everything the CLI needs, with no React in it.
 * Lives in `src/table-features/<name>/meta.ts`.
 *
 * Backward compatibility: like widgets and cells, a released name is permanent. Tables in
 * projects list features by name, so a name is never removed, renamed or given another meaning.
 */
export type TableFeatureMeta = {
  name: string;
  /** Package version that introduced it. */
  since: string;
  /** Short label for the CLI's feature picker. */
  title: string;
  description: string;
  slot: TableFeatureSlot;
  /** Group heading in the CLI's feature picker. */
  group: "Toolbar" | "Columns" | "Rows" | "Footer";
  /** Checked by default when a table is generated. */
  default: boolean;
  /**
   * Whether the feature can work with this endpoint. Returning a string says why not; the CLI
   * shows it and leaves the feature out, so a table never offers what its API cannot do.
   * `context.model` is the schema of a row, for features that depend on what the rows hold.
   */
  available?: (query: QueryDef, context?: { model?: ModelDef }) => true | string;
  /** Why this feature and a conflicting one cannot be on together, as a full sentence. */
  conflictReason?: string;
  /** Features that cannot be on together with this one. */
  conflicts?: string[];
  /** Short text for the terminal sketch of the table. */
  sketch: string;
};

export type TableRow = Record<string, unknown>;

/** What the user is looking at. `page` is 1-based, whatever the API counts from. */
export type TableViewState = {
  page: number;
  size: number;
  /** "" for no sort, `field` ascending, `-field` descending. */
  sort: string;
  search: string;
  /** Filter values by query parameter name. "" means not set. */
  filters: Record<string, string>;
  /** Per-column search text by column name, for tables that search in the browser. */
  columns: Record<string, string>;
  /** The column the rows are grouped by; "" for none. Only with the `grouping` feature. */
  group: string;
  /** The pivot on screen, as `rows~columns~value`; "" for the plain table. Only with the `pivot` feature. */
  pivot: string;
  /**
   * Which groups, parent rows and row details the user opened or closed, so a link or the back
   * button brings the same view. Written by the table; read it with `runtime.openState`.
   */
  open: string;
};

export type TablePatch = Partial<Omit<TableViewState, "filters" | "columns">> & { filters?: Record<string, string>; columns?: Record<string, string> };

/** How one person arranged one table. Kept in the browser, per table id. */
export type TableLayout = {
  hidden: string[];
  order: string[];
  widths: Record<string, number>;
  pinned: string[];
  density: "comfortable" | "compact";
};

/**
 * Everything a feature can read and do. New members may be added in minor versions; existing
 * ones keep their meaning.
 */
export type TableRuntime = {
  table: TableDef;
  query: QueryDef;
  ui: FtgUiContract & FtgTableUiContract;
  t: Translate;
  locale: string;
  direction: "ltr" | "rtl";
  /** True when the endpoint returns everything and the table sorts, searches and pages in the browser. */
  inBrowser: boolean;
  /** Whether a feature is enabled on this table. */
  has: (feature: string) => boolean;

  state: TableViewState;
  setState: (patch: TablePatch) => void;
  layout: TableLayout;
  setLayout: (update: (current: TableLayout) => TableLayout) => void;
  resetLayout: () => void;
  layoutIsDefault: boolean;

  /**
   * Rows of the current view: the current page, or everything loaded so far when scrolling
   * virtually. In a tree these are all nodes, parents and children; in a grouped table, every
   * matching row in group order. Rows of a collapsed group or parent are included.
   */
  rows: TableRow[];
  /**
   * Every row that matches the search and filters and is loaded: the whole list for a table that
   * works in the browser, the same as `rows` otherwise. What totals are calculated from.
   */
  matchingRows: TableRow[];
  /** Whether `matchingRows` is everything that matches, and not just one page or what was scrolled so far. */
  complete: boolean;
  /** Total number of matching rows, when the API reports it. In a tree: of top-level rows. */
  total?: number;
  /** How many paged items are on this page: top-level rows in a tree, `rows.length` otherwise. */
  pageRows: number;
  /** The column the rows are grouped by right now; "" when not grouped. With several, the first. */
  groupBy: string;
  /** Every column the rows are grouped by, outermost first. Set `state.group` to their names joined by commas. */
  groupBys?: string[];
  /** Columns the user can group by. Empty without the `grouping` feature. */
  groupableColumns: ColumnView[];
  /** Number of groups on screen; undefined when not grouped. */
  groups?: number;
  /** Whether rows are nested under parents (the `tree` feature). */
  tree: boolean;
  /** Open or close every group, or every parent row of a tree. */
  setAllOpen: (open: boolean) => void;
  /** Whether every group or parent is open, none is, or some are. Undefined when there is nothing to open. */
  openState?: "all" | "none" | "some";
  pages?: number;
  hasNext: boolean;
  loading: boolean;
  fetching: boolean;
  failed: boolean;
  refetch: () => void;

  /** Visible data columns, in display order. */
  columns: ColumnView[];
  allColumns: ColumnView[];
  selectedRows: TableRow[];
  clearSelection: () => void;
  runAction: (action: RowAction, rows: TableRow[]) => void;
  /**
   * Goes to another page of the app through the provider's `navigate`. `to` is a URL template:
   * `{name}` is filled from the table's `params`, then from `row` when one is given.
   */
  open?: (to: string, row?: TableRow) => void;
  /** The pivot view (the `pivot` feature). Undefined when the table does not have it or cannot offer it. */
  pivot?: {
    /** Whether the pivot is on screen instead of the rows. */
    on: boolean;
    /** Column down the side, column across the top, and the column whose total fills the cells ("#count" counts rows). */
    rows: string;
    columns: string;
    value: string;
    /** Columns that can go down the side or across the top. */
    dimensions: ColumnView[];
    /** Columns that have a total. */
    measures: ColumnView[];
    /** What the Pivot button opens. Undefined when there are not two columns to pivot by. */
    defaults?: { rows: string; columns: string; value: string };
    /** Shows a pivot, or the plain table when called with nothing. */
    set: (next?: { rows: string; columns: string; value: string }) => void;
  };
  /** Editing many rows at once (the `batch-edit` feature). Undefined when the table does not have it. */
  batch?: {
    /** Whether the rows are inputs right now. */
    on: boolean;
    /** Rows with unsaved changes, on any page. */
    changed: number;
    saving: boolean;
    start: () => void;
    /** Checks every changed row, then asks before sending. */
    save: () => void;
    /** Throws the changes away and leaves edit mode. */
    discard: () => void;
  };
  /** Whether this row lets the user see this column's value. False only for a record-scoped field the row denies. */
  canSeeCell: (row: TableRow, column: ColumnView) => boolean;
};

/** Props of a row details component registered in `<FtgProvider rowDetails>`. */
export type RowDetailProps = {
  row: TableRow;
  table: TableDef;
  ui: FtgUiContract & FtgTableUiContract;
  t: Translate;
  locale: string;
};

export type RowDetailComponent = ComponentType<RowDetailProps>;

/** Props every feature component receives. `column` is set for `header-row` features. */
export type TableFeatureProps = {
  runtime: TableRuntime;
  options: Record<string, unknown>;
  column?: ColumnView;
};

export type TableFeatureComponent = ComponentType<TableFeatureProps>;
