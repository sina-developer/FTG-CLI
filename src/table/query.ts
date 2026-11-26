import type { QueryDef, TableDef } from "../core/table-types";
import type { TableRow, TableViewState } from "../table-features/types";

export type Row = TableRow;
export type TableQueryState = TableViewState;

export function getPath(source: unknown, path: string): unknown {
  if (path === "") return source;
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Row)[part];
  }
  return current;
}

export function sortParts(sort: string): { field: string; direction: "asc" | "desc" } | undefined {
  if (!sort) return undefined;
  return sort.startsWith("-") ? { field: sort.slice(1), direction: "desc" } : { field: sort, direction: "asc" };
}

export function fillPath(template: string, values: Record<string, unknown> | undefined): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values?.[name];
    return value === undefined || value === null ? match : encodeURIComponent(String(value));
  });
}

/**
 * The request path for the current view, in the API's own terms. For an endpoint that returns
 * everything at once, paging and sorting are not sent: they happen in the browser.
 */
export function buildRequestPath(query: QueryDef, state: TableQueryState, params?: Record<string, unknown>): string {
  const search = new URLSearchParams();
  const pagination = query.pagination;
  if (pagination.style === "page") {
    search.set(pagination.pageParam, String(state.page - 1 + pagination.base));
    if (pagination.sizeParam) search.set(pagination.sizeParam, String(state.size));
  } else if (pagination.style === "offset") {
    search.set(pagination.offsetParam, String((state.page - 1) * state.size));
    search.set(pagination.limitParam, String(state.size));
  }
  if (pagination.style !== "none") {
    const sort = sortParts(state.sort);
    const value = sort ? query.sort?.fields[sort.field]?.[sort.direction] : undefined;
    if (query.sort && value) search.set(query.sort.param, value);
  }
  if (query.search && state.search.trim() !== "" && pagination.style !== "none") search.set(query.search.param, state.search.trim());
  for (const [name, value] of Object.entries(state.filters)) {
    if (value !== "" && name in query.filters) search.set(name, value);
  }
  const queryString = search.toString();
  return `${fillPath(query.path, params)}${queryString ? `?${queryString}` : ""}`;
}

/** The rows and the total from a response, following the query's response description. */
export function readRows(query: QueryDef, data: unknown): { rows: Row[]; total?: number } {
  const items = getPath(data, query.response.itemsPath);
  const rows = Array.isArray(items) ? (items as Row[]) : [];
  const total = query.response.totalPath ? getPath(data, query.response.totalPath) : undefined;
  return { rows, ...(typeof total === "number" ? { total } : {}) };
}

export function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Whether a row passes the search box and the per-column searches. Undefined when nothing is searched. */
export function rowMatcher(table: TableDef, state: TableQueryState): ((row: Row) => boolean) | undefined {
  const term = state.search.trim().toLocaleLowerCase();
  // Per-column search: every column with text must match its own box.
  const perColumn = Object.entries(state.columns)
    .filter(([, text]) => text.trim() !== "")
    .map(([name, text]) => ({ name, text: text.trim().toLocaleLowerCase(), column: table.columns.find((entry) => entry.name === name) }));
  if (!term && perColumn.length === 0) return undefined;
  return (row) => {
    if (term && !table.columns.some((column) => String(getPath(row, column.path ?? column.name) ?? "").toLocaleLowerCase().includes(term))) return false;
    return perColumn.every(({ name, text, column }) => {
      const value = getPath(row, column?.path ?? name);
      const choice = column?.choices?.find((entry) => entry.value === String(value));
      return `${String(value ?? "")} ${choice?.label.default ?? ""}`.toLocaleLowerCase().includes(text);
    });
  };
}

/** The order the view's sort asks for. Undefined when the view is not sorted. */
export function rowSorter(table: TableDef, state: TableQueryState): ((a: Row, b: Row) => number) | undefined {
  const sort = sortParts(state.sort);
  if (!sort) return undefined;
  const column = table.columns.find((entry) => entry.name === sort.field);
  const path = column?.path ?? sort.field;
  const direction = sort.direction === "asc" ? 1 : -1;
  return (a, b) => compareValues(getPath(a, path), getPath(b, path)) * direction;
}

/**
 * Search, sort and page in the browser, for an endpoint that returns the whole list.
 * With `paginate` off (virtual scrolling) every matching row is returned. `all` is every
 * matching row in order, whatever the page.
 */
export function processInBrowser(table: TableDef, rows: Row[], state: TableQueryState, paginate = true): { rows: Row[]; total: number; all: Row[] } {
  let result = rows;
  const match = rowMatcher(table, state);
  if (match) result = result.filter(match);
  const order = rowSorter(table, state);
  if (order) result = [...result].sort(order);
  if (!paginate) return { rows: result, total: result.length, all: result };
  const start = (state.page - 1) * state.size;
  return { rows: result.slice(start, start + state.size), total: result.length, all: result };
}

/** Whether a column can be sorted: the API says so, or the table sorts in the browser. */
export function canSort(query: QueryDef, column: string): { asc: boolean; desc: boolean } {
  if (query.pagination.style === "none") return { asc: true, desc: true };
  const field = query.sort?.fields[column];
  return { asc: Boolean(field?.asc), desc: Boolean(field?.desc) };
}
