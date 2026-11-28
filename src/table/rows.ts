import type { Aggregate, ColumnView } from "../core/table-types";
import type { FieldDef } from "../core/types";
import { compareValues, getPath, type Row } from "./query";

// ---- trees

/** Where a tree comes from: a list of children inside each row, or a field naming the parent row. */
export type TreeSource = { children?: string; parent?: string };

export type TreeNode = { row: Row; children: TreeNode[] };

/** One row of a flattened tree, in the order it is drawn. */
export type FlatNode = {
  row: Row;
  /** 0 for a top-level row. */
  depth: number;
  /** How many rows are under it, at any depth. The next `size` entries are its descendants. */
  size: number;
};

const MAX_DEPTH = 64;

function nested(rows: Row[], path: string, depth = 0): TreeNode[] {
  return rows.map((row) => {
    const children = depth < MAX_DEPTH ? getPath(row, path) : undefined;
    return { row, children: Array.isArray(children) ? nested(children as Row[], path, depth + 1) : [] };
  });
}

/** Builds a tree from a flat list in which each row names its parent. A row whose parent is not in the list is a top-level row. */
function fromParents(rows: Row[], rowId: string, parentPath: string): TreeNode[] {
  const nodes = rows.map((row): TreeNode => ({ row, children: [] }));
  const byId = new Map<string, TreeNode>();
  rows.forEach((row, index) => {
    const id = row[rowId];
    if (id !== null && id !== undefined) byId.set(String(id), nodes[index] as TreeNode);
  });
  const parentOf = new Map<TreeNode, TreeNode>();
  const roots: TreeNode[] = [];
  for (const node of nodes) {
    const parentId = getPath(node.row, parentPath);
    const parent = parentId === null || parentId === undefined || parentId === "" ? undefined : byId.get(String(parentId));
    if (parent && parent !== node) {
      parent.children.push(node);
      parentOf.set(node, parent);
    } else roots.push(node);
  }
  // Rows that name each other as parents hang from no top-level row; show them rather than lose them.
  const reached = new Set<TreeNode>();
  const mark = (node: TreeNode) => {
    if (reached.has(node)) return;
    reached.add(node);
    node.children.forEach(mark);
  };
  roots.forEach(mark);
  for (const node of nodes) {
    if (reached.has(node)) continue;
    const parent = parentOf.get(node);
    if (parent) parent.children = parent.children.filter((child) => child !== node);
    roots.push(node);
    mark(node);
  }
  return roots;
}

export function buildForest(rows: Row[], source: TreeSource, rowId: string): TreeNode[] {
  if (source.parent) return fromParents(rows, rowId, source.parent);
  return nested(rows, source.children ?? "children");
}

/**
 * The list with the rows that were loaded later, when their parent was opened, put where they
 * belong: under their parent's children, or beside the others when rows name their parent.
 */
export function attachChildren(rows: Row[], source: TreeSource, rowId: string, fetched: Record<string, unknown>): Row[] {
  const loaded = Object.entries(fetched).filter((entry): entry is [string, Row[]] => Array.isArray(entry[1]));
  if (loaded.length === 0) return rows;
  if (source.parent) {
    const parentPath = source.parent;
    const seen = new Set(rows.map((row) => String(row[rowId])));
    const extra: Row[] = [];
    for (const [parent, list] of loaded) {
      for (const row of list) {
        const id = String(row[rowId]);
        if (seen.has(id)) continue;
        seen.add(id);
        // A row the API returned for a parent belongs under it, whether or not it says so itself.
        const named = getPath(row, parentPath);
        extra.push(named === null || named === undefined || named === "" ? withPath(row, parentPath.split("."), parent) : row);
      }
    }
    return extra.length > 0 ? [...rows, ...extra] : rows;
  }
  const path = source.children ?? "children";
  const byParent = new Map(loaded);
  const walk = (list: Row[], depth: number): Row[] =>
    list.map((row) => {
      const own = getPath(row, path);
      const children = byParent.get(String(row[rowId])) ?? (Array.isArray(own) ? (own as Row[]) : undefined);
      return children && depth < MAX_DEPTH ? withPath(row, path.split("."), walk(children, depth + 1)) : row;
    });
  return walk(rows, 0);
}

/** Keeps a row when it matches or anything under it does, so a match is always shown with its parents. */
export function filterForest(nodes: TreeNode[], match: (row: Row) => boolean): TreeNode[] {
  const out: TreeNode[] = [];
  for (const node of nodes) {
    const children = filterForest(node.children, match);
    if (children.length > 0 || match(node.row)) out.push({ row: node.row, children });
  }
  return out;
}

/** Sorts the rows of each level among themselves; a child never leaves its parent. */
export function sortForest(nodes: TreeNode[], compare: (a: Row, b: Row) => number): TreeNode[] {
  return [...nodes].sort((a, b) => compare(a.row, b.row)).map((node) => ({ row: node.row, children: sortForest(node.children, compare) }));
}

export function flattenForest(nodes: TreeNode[]): FlatNode[] {
  const out: FlatNode[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      const entry: FlatNode = { row: node.row, depth, size: 0 };
      out.push(entry);
      const before = out.length;
      walk(node.children, depth + 1);
      entry.size = out.length - before;
    }
  };
  walk(nodes, 0);
  return out;
}

// ---- groups

export type Group = {
  /**
   * What tells the group apart: its value as text ("" for rows without a value). A group inside
   * another group has its parents' values in front, so two "Active" groups under two countries differ.
   */
  key: string;
  value: unknown;
  /** Every row of the group, in drawing order: for a group that holds groups, the rows of all of them. */
  rows: Row[];
  /** How deep the group sits when rows are grouped by more than one column. 0, or left out, is the top. */
  depth?: number;
  /** The column this group is a value of. */
  column?: string;
  /** False for a group that holds other groups instead of rows. */
  leaf?: boolean;
  /** The group's own value as text, without its parents'. */
  own?: string;
  /** The values that lead to the group, outermost first: its parents' and its own. */
  trail?: { column: string; key: string; value: unknown }[];
};

const isEmpty = (value: unknown) => value === null || value === undefined || value === "";

/**
 * Splits rows into groups by one column. Rows keep their order inside a group. Groups follow the
 * order of the column's choices when it has them, their value otherwise; rows without a value come last.
 */
/** The group a value belongs to, as text. */
const keyOf = (value: unknown) => (isEmpty(value) ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

export function groupRows(rows: Row[], column: ColumnView, descending = false): Group[] {
  const path = column.path ?? column.name;
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const value = getPath(row, path);
    const key = keyOf(value);
    let group = groups.get(key);
    if (!group) {
      group = { key, value: isEmpty(value) ? null : value, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  const position = new Map((column.choices ?? []).map((choice, index) => [choice.value, index]));
  const list = [...groups.values()];
  list.sort((a, b) => {
    if (a.key === "" || b.key === "") return a.key === b.key ? 0 : a.key === "" ? 1 : -1;
    const left = position.get(a.key);
    const right = position.get(b.key);
    // Choices keep their own order, yes comes before no, and anything else is ordered by its value.
    const order =
      left !== undefined && right !== undefined ? left - right : typeof a.value === "boolean" && typeof b.value === "boolean" ? Number(b.value) - Number(a.value) : compareValues(a.value, b.value);
    return descending ? -order : order;
  });
  return list;
}

/** Separates the values of a nested group's key. A character no value is typed with. */
const INSIDE = "\u001f";

/**
 * Splits rows by several columns, one inside the other: by the first, then each group by the
 * second, and so on. The result is every group in drawing order, a group before the groups
 * inside it; only the innermost ones (`leaf`) are followed by rows.
 */
export function groupNested(rows: Row[], columns: ColumnView[], descending: (column: ColumnView) => boolean = () => false): Group[] {
  const out: Group[] = [];
  const walk = (subset: Row[], level: number, prefix: string, trail: NonNullable<Group["trail"]>) => {
    const column = columns[level] as ColumnView;
    const leaf = level === columns.length - 1;
    for (const group of groupRows(subset, column, descending(column))) {
      const path = [...trail, { column: column.name, key: group.key, value: group.value }];
      const entry: Group = { ...group, key: level === 0 ? group.key : `${prefix}${INSIDE}${group.key}`, own: group.key, depth: level, column: column.name, leaf, trail: path };
      out.push(entry);
      if (leaf) continue;
      const from = out.length;
      walk(group.rows, level + 1, entry.key, path);
      // The same rows, in the order their groups are drawn.
      entry.rows = out.slice(from).flatMap((inner) => (inner.leaf === false ? [] : inner.rows));
    }
  };
  if (columns.length > 0) walk(rows, 0, "", []);
  return out;
}

// ---- pivot

/** Rows split two ways at once: `rows[i].cells[j]` holds the rows of row group i that are also in column group j. */
export type Pivot = { columns: Group[]; rows: { group: Group; cells: Row[][] }[] };

/**
 * One column each way, or several: with several, every combination of their values that has rows
 * is a line (or a column) of its own, in the order nested groups would have.
 */
export function pivotRows(rows: Row[], rowColumn: ColumnView | ColumnView[], columnColumn: ColumnView | ColumnView[]): Pivot {
  const innermost = (list: ColumnView | ColumnView[]) => groupNested(rows, Array.isArray(list) ? list : [list]).filter((group) => group.leaf !== false);
  const columns = innermost(columnColumn);
  // Which column each row falls under.
  const position = new Map<Row, number>();
  columns.forEach((group, index) => group.rows.forEach((row) => position.set(row, index)));
  return {
    columns,
    rows: innermost(rowColumn).map((group) => {
      const cells: Row[][] = columns.map(() => []);
      for (const row of group.rows) cells[position.get(row) as number]?.push(row);
      return { group, cells };
    }),
  };
}

// ---- totals

/** The result of one column's aggregate. Money in several currencies gives one part per currency. */
export type Summary = { kind: Aggregate; parts: { value: number | string; currency?: string }[] };

/**
 * Calculates a column's aggregate over some rows. Empty values are skipped. Amounts in different
 * currencies are never added together: each currency gets its own result.
 */
export function summarize(rows: Row[], column: ColumnView, field: FieldDef | undefined, canSee?: (row: Row) => boolean): Summary | undefined {
  const kind = column.aggregate;
  if (!kind) return undefined;
  const path = column.path ?? column.name;
  const currencyField = field?.money?.currencyField;
  const buckets = new Map<string, (number | string)[]>();
  let counted = 0;
  for (const row of rows) {
    if (canSee && !canSee(row)) continue;
    const value = getPath(row, path);
    if (isEmpty(value)) continue;
    if (kind === "count") {
      counted += 1;
      continue;
    }
    if (typeof value !== "number" && (kind === "sum" || kind === "avg")) continue;
    if (typeof value !== "number" && typeof value !== "string") continue;
    const currency = currencyField ? String(row[currencyField] ?? "") : "";
    const bucket = buckets.get(currency);
    if (bucket) bucket.push(value);
    else buckets.set(currency, [value]);
  }
  if (kind === "count") return { kind, parts: [{ value: counted }] };
  const parts: Summary["parts"] = [];
  for (const [currency, values] of buckets) {
    let result: number | string;
    if (kind === "sum" || kind === "avg") {
      const total = (values as number[]).reduce((sum, value) => sum + value, 0);
      result = kind === "sum" ? total : total / values.length;
    } else {
      result = values.reduce((best, value) => ((kind === "min" ? compareValues(value, best) < 0 : compareValues(value, best) > 0) ? value : best));
    }
    parts.push(currencyField ? { value: result, currency } : { value: result });
  }
  return { kind, parts };
}

// ---- a saved row

function withPath(source: Row, parts: string[], value: unknown): Row {
  const [first, ...rest] = parts as [string, ...string[]];
  if (rest.length === 0) return { ...source, [first]: value };
  const inner = source[first];
  return { ...source, [first]: withPath(inner !== null && typeof inner === "object" ? (inner as Row) : {}, rest, value) };
}

function replaceIn(list: Row[], rowId: string, updated: Row, children?: string): Row[] {
  const id = String(updated[rowId]);
  return list.map((row) => {
    // What the API did not send back (the row's children, its capabilities) is kept.
    if (String(row[rowId]) === id) return { ...row, ...updated };
    const below = children ? getPath(row, children) : undefined;
    return children && Array.isArray(below) ? withPath(row, children.split("."), replaceIn(below as Row[], rowId, updated, children)) : row;
  });
}

/**
 * A list response (one page, the whole list, or the pages of a scrolled list) with one row
 * replaced by its saved version, so the table shows the change before the list is loaded again.
 */
export function replaceRow(response: { itemsPath: string }, rowId: string, data: unknown, updated: Row, children?: string): unknown {
  if (data === null || typeof data !== "object") return data;
  const pages = (data as { pages?: unknown }).pages;
  if (!Array.isArray(data) && Array.isArray(pages)) return { ...(data as object), pages: pages.map((page) => replaceRow(response, rowId, page, updated, children)) };
  const items = getPath(data, response.itemsPath);
  if (!Array.isArray(items)) return data;
  const next = replaceIn(items as Row[], rowId, updated, children);
  return response.itemsPath === "" ? next : withPath(data as Row, response.itemsPath.split("."), next);
}

// ---- what is drawn

/** One line of the table body, in drawing order. `index` points into the rows the table holds. */
export type DisplayEntry =
  | { kind: "group"; key: string; group: Group; open: boolean; /** Index of the group's first row. */ start: number }
  | { kind: "row"; index: number; depth: number; /** Rows under it; 0 for a row without children. */ size: number; open: boolean }
  | { kind: "detail"; index: number };

/**
 * The body of the table as a flat list: group headings, the rows of open groups and open
 * parents, and a details line under each row that has its details open.
 */
export function buildDisplay(input: {
  count: number;
  ids: string[];
  groups?: Group[];
  nodes?: FlatNode[];
  /** Whether a group (`g:<key>`) or a parent row (`r:<id>`) is open. */
  isOpen: (key: string, depth: number) => boolean;
  hasDetail?: (id: string) => boolean;
}): DisplayEntry[] {
  const { count, ids, groups, nodes, isOpen, hasDetail } = input;
  const out: DisplayEntry[] = [];
  const pushRow = (index: number, depth: number, size: number, open: boolean) => {
    out.push({ kind: "row", index, depth, size, open });
    if (hasDetail?.(ids[index] as string)) out.push({ kind: "detail", index });
  };
  if (groups) {
    let start = 0;
    /** The depth of the closed group everything deeper is hidden under. */
    let closedAt: number | undefined;
    for (const group of groups) {
      const depth = group.depth ?? 0;
      const leaf = group.leaf !== false;
      if (closedAt !== undefined && depth > closedAt) {
        // Inside a closed group: nothing is drawn, but its rows still count.
        if (leaf) start += group.rows.length;
        continue;
      }
      closedAt = undefined;
      const open = isOpen(`g:${group.key}`, depth);
      out.push({ kind: "group", key: group.key, group, open, start });
      if (!open) closedAt = depth;
      if (!leaf) continue;
      if (open) for (let offset = 0; offset < group.rows.length; offset += 1) pushRow(start + offset, 0, 0, false);
      start += group.rows.length;
    }
    return out;
  }
  if (nodes) {
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index] as FlatNode;
      const open = node.size > 0 && isOpen(`r:${ids[index]}`, node.depth);
      pushRow(index, node.depth, node.size, open);
      // Everything under a closed parent is skipped in one step.
      if (!open) index += node.size;
    }
    return out;
  }
  for (let index = 0; index < count; index += 1) pushRow(index, 0, 0, false);
  return out;
}

/** The top edge of every entry, for drawing only the ones in view. The last value is the full height. */
export function measure(display: DisplayEntry[], rowHeight: number, detailHeight: number): number[] {
  const tops = new Array<number>(display.length + 1);
  let top = 0;
  for (let index = 0; index < display.length; index += 1) {
    tops[index] = top;
    top += (display[index] as DisplayEntry).kind === "detail" ? detailHeight : rowHeight;
  }
  tops[display.length] = top;
  return tops;
}

/** The first entry whose bottom edge is below `offset`. */
export function entryAt(tops: number[], offset: number): number {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tops[middle + 1] as number) <= offset) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, Math.max(0, tops.length - 2));
}
