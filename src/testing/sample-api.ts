import type { QueryDef, TableDef } from "../core/table-types";
import type { FieldDef, ModelDef } from "../core/types";

type Row = Record<string, unknown>;

const FIRST = ["Sara", "Omid", "Lena", "Amir", "Zoe", "Reza", "Maya", "Kian", "Nora", "Arman", "Tara", "Navid"];
const LAST = ["Ahmadi", "Karimi", "Schmidt", "Rossi", "Tehrani", "Novak", "Hosseini", "Meyer", "Rahimi", "Silva"];
const WORDS = ["Atlas", "Borealis", "Cobalt", "Delta", "Ember", "Fjord", "Garnet", "Harbor", "Indigo", "Juniper"];
const pick = <T,>(list: T[], index: number): T => list[index % list.length] as T;
const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/** A believable value for one field of row `index`. Deterministic: the same index always gives the same value. */
function sampleValue(name: string, field: FieldDef, index: number, depth = 0): unknown {
  if (field.nullable && !field.required && index % 7 === 3) return null;
  switch (field.type) {
    case "enum":
      return pick(field.values ?? [""], index);
    case "boolean":
      return index % 3 !== 0;
    case "date":
      return new Date(Date.UTC(2026, 0, 1 + (index % 365))).toISOString().slice(0, 10);
    case "datetime":
      return new Date(Date.UTC(2026, 0, 1 + (index % 365), index % 24, (index * 7) % 60)).toISOString();
    case "integer":
    case "number": {
      if (/version/i.test(name)) return 1 + (index % 4);
      const base = 5 + ((index * 37) % 995);
      // Money in minor units: whole amounts with cents.
      if (field.money?.unit === "minor") return base * 10 ** field.money.exponent + (index % 2 ? 99 : 50) * (field.money.exponent > 0 ? 1 : 0);
      return field.type === "integer" ? base : base + 0.5;
    }
    case "object": {
      const inner: Row = {};
      for (const [key, sub] of Object.entries(field.fields ?? {})) {
        // A reference to another entity: a handful of them, shared by many rows.
        inner[key] = key === "id" ? `ref-${(index % 6) + 1}` : /name|title|label/i.test(key) ? `${pick(WORDS, index % 6)} ${words(name)}` : sampleValue(key, sub, index % 6, depth);
      }
      return inner;
    }
    case "array":
      // A list of plain values (keywords, channels) gets up to three of them.
      if (field.items && field.items.type !== "object" && field.items.type !== "array" && depth === 0) {
        const items = field.items;
        const values = Array.from({ length: index % 4 }, (_value, at) => sampleValue(name, { ...items, nullable: false }, index + at, depth + 1));
        return [...new Set(values.map((value) => JSON.stringify(value)))].map((value) => JSON.parse(value) as unknown);
      }
      // A list of objects (the lines of an invoice) gets one to three of them; lists inside those stay empty.
      if (field.items?.type !== "object" || depth > 0) return [];
      return Array.from({ length: 1 + (index % 3) }, (_line, line) => sampleValue(name, field.items as FieldDef, index * 3 + line, depth + 1));
    default:
      break;
  }
  if (name === "id" || field.format === "uuid") return `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
  if (field.format === "email") return `${pick(FIRST, index).toLowerCase()}.${pick(LAST, index * 3).toLowerCase()}${index >= 120 ? index : ""}@example.com`;
  if (field.format === "uri") return `https://example.com/${words(name).replace(/ /g, "-")}/${index + 1}`;
  if (/phone|mobile|tel$/i.test(name)) return `+98912${String(1000000 + ((index * 7919) % 8999999)).slice(0, 7)}`;
  if (/^first/i.test(name)) return pick(FIRST, index);
  if (/^last|surname|family/i.test(name)) return pick(LAST, index * 3);
  if (/sku|code|reference|number$/i.test(name)) return `${pick(WORDS, index).slice(0, 3).toUpperCase()}-${String(1000 + index).slice(-4)}`;
  if (/name|title/i.test(name)) return `${pick(WORDS, index)} ${pick(WORDS, index * 7 + 3).toLowerCase()} ${index + 1}`;
  const text = `${words(name).replace(/^\w/, (c) => c.toUpperCase())} ${index + 1}`;
  return field.maxLength && text.length > field.maxLength ? text.slice(0, field.maxLength) : text;
}

/** `count` sample rows for a model, the same every time. */
export function sampleRows(model: ModelDef, count: number): Row[] {
  return Array.from({ length: count }, (_, index) => {
    const row: Row = {};
    for (const [name, field] of Object.entries(model.fields)) row[name] = sampleValue(name, field, index);
    return row;
  });
}

/**
 * Turns flat sample rows into a tree, the way the table's `tree` feature expects it: about one
 * row in six is a top-level row, with children and a few grandchildren under it. With
 * `children` the rows are nested and only the top-level ones are returned; with `parent` the
 * list stays flat and each row names its parent.
 */
export function shapeTree(rows: Row[], source: { children?: string; parent?: string }, rowId: string): Row[] {
  const roots: Row[] = [];
  let root: Row | undefined;
  let child: Row | undefined;
  rows.forEach((row, index) => {
    const step = index % 6;
    const parent = step === 0 ? undefined : step <= 3 ? root : child;
    if (step === 0) root = row;
    else if (step <= 3) child = row;
    if (source.children) {
      setPath(row, source.children, []);
      if (parent) (getAt(parent, source.children) as Row[]).push(row);
      else roots.push(row);
    } else if (source.parent) {
      setPath(row, source.parent, parent ? parent[rowId] : null);
    }
  });
  return source.children ? roots : rows;
}

function findRow(rows: Row[], rowId: string, id: string, children?: string): Row | undefined {
  for (const row of rows) {
    if (String(row[rowId]) === id) return row;
    const below = children ? getAt(row, children) : undefined;
    const found = Array.isArray(below) ? findRow(below as Row[], rowId, id, children) : undefined;
    if (found) return found;
  }
  return undefined;
}

function getAt(source: Row, path: string): unknown {
  let node: unknown = source;
  for (const part of path.split(".")) node = node && typeof node === "object" ? (node as Row)[part] : undefined;
  return node;
}

function setPath(target: Row, path: string, value: unknown): void {
  const parts = path.split(".");
  let node = target;
  parts.slice(0, -1).forEach((part) => {
    node = (node[part] ??= {}) as Row;
  });
  node[parts.at(-1) as string] = value;
}

const pattern = (template: string) => new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "([^/]+)")}$`);

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Answers one list request the way the query says the API behaves: filters, search, sort, then a page. */
function listResponse(query: QueryDef, rows: Row[], search: URLSearchParams): unknown {
  let result = rows;
  for (const [param, filter] of Object.entries(query.filters)) {
    const wanted = search.get(param);
    if (wanted === null || wanted === "") continue;
    const field = filter.field ?? param;
    result = result.filter((row) => {
      if (filter.relation) {
        // A filter by another record: the row's reference (or one of its references) has that ID.
        const target = row[filter.relation.readField];
        const idKey = filter.relation.idKey;
        const ids = (Array.isArray(target) ? target : [target]).map((entry) => (entry && typeof entry === "object" ? String((entry as Row)[idKey]) : ""));
        return ids.includes(wanted);
      }
      const value = row[field];
      if (filter.type === "enum" || filter.type === "boolean" || filter.type === "integer" || filter.type === "number") return String(value) === wanted;
      return String(value ?? "").toLowerCase().includes(wanted.toLowerCase());
    });
  }
  const term = query.search ? search.get(query.search.param)?.trim().toLowerCase() : undefined;
  if (term) result = result.filter((row) => Object.values(row).some((value) => typeof value === "string" && value.toLowerCase().includes(term)));
  const sortValue = query.sort ? search.get(query.sort.param) : null;
  if (query.sort && sortValue) {
    for (const [field, values] of Object.entries(query.sort.fields)) {
      const direction = values.asc === sortValue ? 1 : values.desc === sortValue ? -1 : 0;
      if (direction !== 0) result = [...result].sort((a, b) => compare(a[field], b[field]) * direction);
    }
  }
  const total = result.length;
  const pagination = query.pagination;
  if (pagination.style === "page") {
    const size = Number(search.get(pagination.sizeParam ?? "") ?? 20) || 20;
    const page = Math.max(0, Number(search.get(pagination.pageParam) ?? pagination.base) - pagination.base);
    result = result.slice(page * size, page * size + size);
  } else if (pagination.style === "offset") {
    const offset = Number(search.get(pagination.offsetParam) ?? 0) || 0;
    const limit = Number(search.get(pagination.limitParam) ?? 20) || 20;
    result = result.slice(offset, offset + limit);
  }
  if (query.response.itemsPath === "") return result;
  const body: Row = {};
  setPath(body, query.response.itemsPath, result);
  if (query.response.totalPath) setPath(body, query.response.totalPath, total);
  return body;
}

/**
 * Stand-in choices for the filters of these tables that load theirs from a data source: the
 * records the sample rows point at, so choosing one narrows the list the way the real API would.
 */
export function sampleDataSources(tables: TableDef[]): Record<string, () => Promise<{ value: string; label: string }[]>> {
  const out: Record<string, () => Promise<{ value: string; label: string }[]>> = {};
  for (const table of tables) {
    for (const filter of table.filters) {
      const relation = table.query.filters[filter.name]?.relation;
      if (!filter.dataSource || !relation || out[filter.dataSource]) continue;
      const seen = new Map<string, string>();
      for (const row of sampleRows(table.model, 12)) {
        const target = row[relation.readField];
        for (const entry of Array.isArray(target) ? target : [target]) {
          if (!entry || typeof entry !== "object") continue;
          const record = entry as Row;
          const id = String(record[relation.idKey]);
          if (!seen.has(id)) seen.set(id, String(record[relation.labelKey ?? "name"] ?? id));
        }
      }
      const options = [...seen].map(([value, label]) => ({ value, label }));
      out[filter.dataSource] = async () => options;
    }
  }
  return out;
}

/** What a network does to a response: the caller gets its own copy, never the objects the backend keeps. */
const copy = <T,>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

export type SampleApiOptions = {
  /** Rows per table. Default: 250. */
  rows?: number;
  /** Pretend network delay in milliseconds. Default: 200. */
  delay?: number;
  /** Called with every request, for showing or asserting what was sent. */
  onRequest?: (request: { method: string; path: string; body?: unknown }) => void;
};

/**
 * A stand-in backend for tables: it serves each table's list endpoint from generated rows and
 * behaves the way the table's api definition says the real one does (paging, sorting, filters,
 * search, delete). For previews, playgrounds and tests; nothing leaves the page.
 */
export function createSampleApi(tables: TableDef[], options: SampleApiOptions = {}) {
  const data = new Map<string, Row[]>();
  const rowsOf = (table: TableDef) => {
    if (!data.has(table.query.id)) {
      const rows = sampleRows(table.model, options.rows ?? 250);
      // A table with tree rows gets rows that are nested the way it reads them.
      const tree = table.features.find((feature) => feature.name === "tree")?.options as { children?: string; parent?: string } | undefined;
      data.set(table.query.id, tree && (typeof tree.children === "string" || typeof tree.parent === "string") ? shapeTree(rows, tree, table.query.rowId) : rows);
    }
    return data.get(table.query.id) as Row[];
  };
  return {
    request: async ({ method, path, body }: { method: string; path: string; body?: unknown }): Promise<{ status: number; data: unknown }> => {
      options.onRequest?.({ method, path, body });
      const delay = options.delay ?? 200;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const url = new URL(path, "http://sample.invalid");
      for (const table of tables) {
        const query = table.query;
        if (method === "GET" && pattern(query.path).test(url.pathname)) return { status: 200, data: copy(listResponse(query, rowsOf(table), url.searchParams)) };
        const saved = query.update && (method === "PUT" || method === "PATCH") ? pattern(query.update.path).exec(url.pathname) : null;
        if (saved) {
          const tree = table.features.find((feature) => feature.name === "tree")?.options as { children?: string } | undefined;
          const row = findRow(rowsOf(table), query.rowId, decodeURIComponent(saved[saved.length - 1] ?? ""), tree?.children);
          if (!row) return { status: 404, data: null };
          // The request is in the write shape; what has the same name in a row is taken over.
          for (const [key, value] of Object.entries((body ?? {}) as Row)) {
            const current = row[key];
            if (key in row && (current === null || typeof current !== "object" || Array.isArray(current))) row[key] = value;
          }
          return { status: 200, data: copy(row) };
        }
        const removed = query.remove && method === "DELETE" ? pattern(query.remove.path).exec(url.pathname) : null;
        if (removed) {
          const id = decodeURIComponent(removed[removed.length - 1] ?? "");
          const rows = rowsOf(table);
          const index = rows.findIndex((row) => String(row[query.rowId]) === id);
          if (index < 0) return { status: 404, data: null };
          rows.splice(index, 1);
          return { status: 204, data: null };
        }
      }
      if (method === "GET") return { status: 404, data: null };
      return { status: method === "POST" ? 201 : 200, data: body ?? null };
    },
  };
}
