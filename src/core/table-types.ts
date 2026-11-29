import type { FieldDef, FieldView, Message, ModelDef, OperationDef } from "./types";

/**
 * The API side of one table: the list endpoint, how it pages, sorts and filters, and where the
 * rows are in its response. Lives in the feature's `api/` folder, apart from the Model.
 * Read from the spec, so a table never offers a sort or a filter the API does not have.
 */
export type QueryDef = {
  format: number;
  /** operationId in the spec. */
  id: string;
  /** Named API (backend) from ftg.config.ts. */
  api: string;
  /** The entity the rows are. */
  entity: string;
  kind: "list";
  method: "GET";
  path: string;
  pagination:
    | { style: "page"; pageParam: string; sizeParam?: string; /** Number of the first page: 0 or 1. */ base: number; maxSize?: number }
    | { style: "offset"; offsetParam: string; limitParam: string; maxSize?: number }
    /** The endpoint returns everything at once; the table pages, sorts and searches in the browser. */
    | { style: "none" };
  /** Sortable fields with the exact value the API expects for each direction. */
  sort?: { param: string; fields: Record<string, { asc?: string; desc?: string }> };
  /** Query parameters that filter the list, by parameter name. `field` is the model field it filters, when known. */
  filters: Record<string, FieldDef & { field?: string }>;
  /** Free-text search parameter. */
  search?: { param: string };
  response: {
    schema?: string;
    /** Dot path to the rows; "" when the response is the array itself. */
    itemsPath: string;
    /** Dot path to the total number of rows, when the API reports it. */
    totalPath?: string;
    /**
     * Dot path to totals the API worked out over the whole list, by field name (`{ amount: 91250 }`).
     * The totals row shows these in place of adding up the rows that happen to be loaded.
     */
    totalsPath?: string;
  };
  /** Field that identifies a row. */
  rowId: string;
  /**
   * The endpoint that lists the rows under one row (`GET /accounts/{id}/children`), when the spec has
   * one. A table with tree rows loads a parent's children through it when the parent is opened.
   */
  children?: { operationId: string; path: string };
  /** DELETE endpoint of the same entity, when the spec has one. */
  remove?: { operationId: string; path: string };
  /** POST endpoint of the same list, when the spec has one. What the "New" button (the `create` feature) leads to a form of. */
  create?: { operationId: string; path: string };
  /**
   * An endpoint that saves several rows in one request (PATCH or PUT on the list's path, with a
   * list of rows as its body), when the spec has one. Editing many rows saves through it;
   * without it they are saved one by one. `itemsPath` is where the rows go in the body ("" for a bare list).
   */
  bulkUpdate?: { operationId: string; method: "PUT" | "PATCH"; path: string; itemsPath: string };
  /** The endpoint that saves one row: PATCH when the spec has one, PUT otherwise. What editing rows in a table saves through. */
  update?: { operationId: string; method: "PUT" | "PATCH"; path: string };
};

export type QueryOverrides = Partial<Pick<QueryDef, "pagination" | "sort" | "search" | "response" | "rowId" | "remove" | "update" | "create" | "children" | "bulkUpdate">> & {
  filters?: Record<string, Partial<FieldDef & { field?: string }>>;
};

/** What a totals row or a group heading shows for a column. */
export type Aggregate = "sum" | "avg" | "min" | "max" | "count";

/** How one column is shown. `cell` names an entry of the cell registry. */
export type ColumnView = {
  /** Unique within the table; the model field it shows unless `path` says otherwise. */
  name: string;
  /** Dot path into the row for nested values (`country.name`). */
  path?: string;
  cell: string;
  header: Message;
  /** Default width in pixels. The user can resize it. */
  width?: number;
  align?: "start" | "end" | "center";
  /** Hidden until the user turns it on. */
  hidden?: boolean;
  /** Pinned to the start edge by default. */
  pinned?: boolean;
  /** Labels of enum values. */
  choices?: { value: string; label: Message }[];
  /**
   * What the totals row and group headings show for this column. Used by the `totals` and
   * `grouping` features; without them it does nothing.
   */
  aggregate?: Aggregate;
  /** Offered in the "Group by" menu of the `grouping` feature. */
  groupable?: boolean;
  /** Free-form, cell-specific options. Plain data only. */
  options?: Record<string, unknown>;
};

/** A filter control in the toolbar. `name` is a key of `query.filters`. */
export type FilterView = {
  name: string;
  control: "text" | "select" | "boolean" | "number" | "date";
  label: Message;
  choices?: { value: string; label: Message }[];
  /**
   * For a `select` whose choices are records of another entity (a `categoryId` filter): the
   * named option loader from the provider's data sources, the same one a form field of that name uses.
   */
  dataSource?: string;
};

export type RowAction = {
  id: string;
  label: Message;
  /**
   * - `navigate`: go to `to`, a URL template filled from the row (`/users/{id}/edit`).
   * - `delete`: call the query's DELETE endpoint after a confirmation.
   * - `custom`: call the handler registered under `id` in the provider's `actions`. It gets the
   *   rows the action applies to; when it is done the list is loaded again, and if it throws the
   *   table says the action failed.
   */
  kind: "navigate" | "delete" | "custom";
  to?: string;
  /** Ask before running. For `navigate` and `custom` actions; `delete` always asks. */
  confirm?: { title: Message; description?: Message };
  destructive?: boolean;
  /** Also offered for several selected rows at once. */
  bulk?: boolean;
};

/**
 * One enabled table feature. `name` is an entry of the table feature registry: a toolbar item
 * (search, filters, view menu, refresh, export), a header row (column search), a footer
 * (pagination, row count), a bar (bulk actions) or a behavior (resizing, reordering and pinning
 * columns, selecting rows, virtual scrolling, totals, grouping, tree rows, row details). The
 * order is the order they are drawn in.
 */
export type TableFeatureUse = {
  name: string;
  /** Free-form, feature-specific options. Plain data only. */
  options?: Record<string, unknown>;
};

export type TableDef = {
  format: number;
  /** Stable ID, `<entity>.list`. Also the key the user's column layout is stored under. */
  id: string;
  /** The entity schema the rows follow. */
  model: ModelDef;
  /** The list endpoint. */
  query: QueryDef;
  columns: ColumnView[];
  filters: FilterView[];
  rowActions: RowAction[];
  /** What the table offers, in drawing order. Chosen per table when it is generated. */
  features: TableFeatureUse[];
  pageSizes: number[];
  pageSize: number;
  /** Initial sort, `field` or `-field`. */
  defaultSort?: string;
  density: "comfortable" | "compact";
  empty: { title: Message; description?: Message };
  /**
   * Editing a row in place (the `row-edit` feature): the endpoint a row is saved through, and how
   * each of its fields is edited. `fields` lists every field of the request, as a form would; a
   * field is edited in the grid when a column shows it, and sent as the row has it otherwise.
   */
  edit?: { operation: OperationDef; fields: FieldView[] };
  /** Set by `fromTemplate`: the template this table is arranged by, and the version it was written for. */
  template?: { name: string; version: number };
};
