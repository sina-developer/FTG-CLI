import type { QueryDef } from "../../core/table-types";
import type { FieldDef, ModelDef } from "../../core/types";
import { SCHEMA_FORMAT } from "../../core/version";
import { CliError } from "../util/output";
import { camel } from "../util/paths";
import { convert, jsonSchemaOf, operationsOf, shapeFields, successResponse, type Diagnostic, type FieldHints } from "./ir";
import { deref, type Json, type LoadedSpec } from "./load";

const PAGE_PARAMS = ["page", "pageNumber", "pageIndex", "page_number", "p"];
const SIZE_PARAMS = ["size", "pageSize", "perPage", "per_page", "page_size", "limit"];
const OFFSET_PARAMS = ["offset", "skip"];
const LIMIT_PARAMS = ["limit", "take", "size"];
const SORT_PARAMS = ["sort", "sortBy", "orderBy", "order_by", "ordering", "order"];
const SEARCH_PARAMS = ["q", "search", "query", "keyword", "term"];
const TOTALS_KEYS = ["totals", "sums", "aggregates"];
const TOTAL_KEYS = ["total", "totalElements", "totalCount", "totalItems", "count", "total_count"];

export type ListIR = {
  /** camelCase entity name, from the tag. */
  resource: string;
  tag: string;
  /** The entity schema, read from the rows of the list response. */
  model: ModelDef;
  query: QueryDef;
  /** Titles and enum labels of the row fields. */
  hints: Record<string, FieldHints>;
  /** Titles and enum labels of the filter parameters. */
  filterHints: Record<string, FieldHints>;
  /** Whether the entity can be edited (PUT or PATCH on the item path), for the row's Edit action. */
  editable: boolean;
  /** The list path, for URL templates. */
  path: string;
  warnings: Diagnostic[];
};

type Param = { name: string; schema: Json; node: Json };

/** A sort value such as `name`, `-name`, `name,desc` or `name:asc`, split into field and direction. */
export function parseSortValue(value: string): { field: string; direction: "asc" | "desc" } | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const suffixed = /^(.+?)[,:\s.]+(asc|desc)$/i.exec(text);
  if (suffixed) return { field: suffixed[1] as string, direction: (suffixed[2] as string).toLowerCase() as "asc" | "desc" };
  if (text.startsWith("-")) return { field: text.slice(1), direction: "desc" };
  if (text.startsWith("+")) return { field: text.slice(1), direction: "asc" };
  return { field: text, direction: "asc" };
}

/**
 * Reads everything a table needs from a GET list operation: how it pages, what it can sort and
 * filter by, where the rows are, and the schema of a row. Nothing is assumed that the spec does
 * not say; what had to be guessed is reported.
 */
export function buildList(spec: LoadedSpec, operationId: string, api: string): ListIR {
  const doc = spec.doc;
  const all = operationsOf(doc);
  const found = all.find((entry) => entry.op.operationId === operationId);
  if (!found) {
    throw new CliError({
      code: "OPERATION_NOT_FOUND",
      message: `The spec has no operation "${operationId}".`,
      fix: `List operations in this spec: ${all.filter((entry) => entry.method === "get" && !/\{[^}]+\}$/.test(entry.path)).map((entry) => entry.op.operationId).filter(Boolean).join(", ") || "none"}.`,
      operation: operationId,
    });
  }
  const { path, method, op, pathItem } = found;
  if (method !== "get" || /\{[^}]+\}$/.test(path)) {
    throw new CliError({
      code: "OPERATION_NOT_A_LIST",
      message: `"${operationId}" is ${method.toUpperCase()} ${path}; tables are generated from GET list endpoints.`,
      fix: "Pick a GET operation on a collection path, such as GET /users.",
      operation: operationId,
    });
  }
  const tags = Array.isArray(op.tags) ? (op.tags as unknown[]) : [];
  const tag = String(tags[0] ?? "Untagged");
  const resource = camel(tag);
  const warnings: Diagnostic[] = [];
  const warn = (code: string, message: string, fix: string) => warnings.push({ code, operation: operationId, message, fix });

  // ---- where the rows are
  const responseSchema = successResponse(doc, op);
  if (!responseSchema) {
    throw new CliError({
      code: "LIST_NO_RESPONSE",
      message: `"${operationId}" documents no JSON response, so there is nothing to build columns from.`,
      fix: "Document the 200 response with a named schema (see docs/openapi-backend-rules.md in the ftg package, section 10).",
      operation: operationId,
    });
  }
  const envelope = deref(doc, responseSchema);
  let itemsPath = "";
  let itemSchema: unknown;
  let totalPath: string | undefined;
  let totalsPath: string | undefined;
  if (envelope.node.type === "array" || envelope.node.items) {
    itemSchema = envelope.node.items;
  } else {
    const properties = (envelope.node.properties ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(properties)) {
      const property = deref(doc, value).node;
      if (!itemSchema && (property.type === "array" || property.items)) {
        itemsPath = key;
        itemSchema = property.items;
      }
    }
    totalPath = TOTAL_KEYS.find((key) => key in properties);
    // Totals over the whole list, worked out by the API: an object beside the rows.
    totalsPath = TOTALS_KEYS.find((key) => key in properties && (deref(doc, properties[key]).node.type === "object" || deref(doc, properties[key]).node.properties));
  }
  if (!itemSchema) {
    throw new CliError({
      code: "LIST_NO_ROWS",
      message: `The response of "${operationId}" has no array of rows.`,
      fix: "Return the rows as an array property of the response (for example `items`), or as the response itself.",
      operation: operationId,
    });
  }
  const item = shapeFields(doc, itemSchema);
  const model: ModelDef = { format: SCHEMA_FORMAT, entity: resource, ...(item.name ? { schema: item.name } : {}), fields: item.fields };

  // ---- query parameters
  const params: Param[] = [...((pathItem.parameters as unknown[]) ?? []), ...((op.parameters as unknown[]) ?? [])]
    .map((entry) => deref(doc, entry).node)
    .filter((node) => node.in === "query" && typeof node.name === "string")
    .map((node) => ({ name: String(node.name), node, schema: deref(doc, node.schema).node }));
  const take = (names: string[]) => {
    const index = params.findIndex((param) => names.includes(param.name));
    return index >= 0 ? params.splice(index, 1)[0] : undefined;
  };

  let pagination: QueryDef["pagination"] = { style: "none" };
  const offset = take(OFFSET_PARAMS);
  if (offset) {
    const limit = take(LIMIT_PARAMS);
    if (limit) {
      pagination = { style: "offset", offsetParam: offset.name, limitParam: limit.name, ...(typeof limit.schema.maximum === "number" ? { maxSize: limit.schema.maximum } : {}) };
    } else {
      warn("PAGINATION_INCOMPLETE", `"${operationId}" has "${offset.name}" but no limit parameter; the table loads the whole list instead.`, "Add a limit parameter to the spec.");
    }
  } else {
    const page = take(PAGE_PARAMS);
    if (page) {
      const size = take(SIZE_PARAMS);
      let base = typeof page.schema.minimum === "number" ? page.schema.minimum : undefined;
      if (base === undefined) {
        // Not stated: page/size is the Spring convention (first page 0); anything else usually starts at 1.
        base = page.name === "page" && size?.name === "size" ? 0 : 1;
        warn(
          "PAGE_BASE_ASSUMED",
          `The spec does not say whether "${page.name}" starts at 0 or 1; ${base} is assumed.`,
          `Add \`minimum: ${base}\` to the "${page.name}" parameter, or set pagination.base in the table's api file.`,
        );
      }
      pagination = {
        style: "page",
        pageParam: page.name,
        ...(size ? { sizeParam: size.name } : {}),
        base,
        ...(size && typeof size.schema.maximum === "number" ? { maxSize: size.schema.maximum } : {}),
      };
    }
  }

  let sort: QueryDef["sort"];
  const sortParam = take(SORT_PARAMS);
  if (sortParam) {
    const values = Array.isArray(sortParam.schema.enum) ? (sortParam.schema.enum as unknown[]).map(String) : [];
    if (values.length === 0) {
      warn("SORT_NOT_LISTED", `"${sortParam.name}" does not list the fields it can sort by, so the table offers no sorting.`, "List the sortable fields as an `enum` on the sort parameter (see docs/openapi-backend-rules.md in the ftg package, section 10).");
    } else {
      const fields: NonNullable<QueryDef["sort"]>["fields"] = {};
      for (const value of values) {
        const parsed = parseSortValue(value);
        if (!parsed) continue;
        (fields[parsed.field] ??= {})[parsed.direction] = value;
      }
      sort = { param: sortParam.name, fields };
    }
  }

  const searchParam = take(SEARCH_PARAMS);
  const filters: QueryDef["filters"] = {};
  const filterHints: Record<string, FieldHints> = {};
  for (const param of params) {
    const converted = convert(doc, param.node.schema, false);
    const { example: _example, ...def } = converted.def;
    // A parameter named after a row field filters that field.
    let field = param.name in item.fields ? param.name : undefined;
    // `<name>Id` beside a reference `<name>` on the rows (or a list of them) filters by that record:
    // the same pairing a form field gets, so the filter can offer names instead of asking for an ID.
    let relation: FieldDef["relation"];
    const base = /Ids?$/.test(param.name) ? param.name.replace(/Ids?$/, "") : undefined;
    if (base && !field) {
      const candidates = [base, `${base}s`, base.endsWith("y") ? `${base.slice(0, -1)}ies` : "", `${base}es`].filter(Boolean);
      for (const candidate of candidates) {
        const target = item.fields[candidate];
        const shape = target?.type === "object" ? target.fields : target?.type === "array" && target.items?.type === "object" ? target.items.fields : undefined;
        if (!shape?.id) continue;
        relation = { readField: candidate, idKey: "id", ...(shape.name ? { labelKey: "name" } : shape.title ? { labelKey: "title" } : {}), ...(target?.type === "array" ? { many: true } : {}) };
        field = candidate;
        break;
      }
    }
    filters[param.name] = { ...(def as FieldDef), required: false, ...(field ? { field } : {}), ...(relation ? { relation } : {}) };
    filterHints[param.name] = {
      ...converted.hints,
      ...(typeof param.node.description === "string" && !converted.hints.description ? { description: param.node.description } : {}),
    };
  }

  // ---- the rest of the entity's endpoints
  const itemPath = all.filter((entry) => entry.path.startsWith(`${path}/{`) && /^\/\{[^}]+\}$/.test(entry.path.slice(path.length)));
  const rowId = "id" in item.fields ? "id" : (Object.entries(item.fields).find(([, field]) => field.format === "uuid")?.[0] ?? Object.keys(item.fields)[0] ?? "id");
  const remover = itemPath.find((entry) => entry.method === "delete");
  // The rows under one row, as a list of their own: what a tree loads when a parent is opened.
  const below = all.find((entry) => entry.method === "get" && entry.path.startsWith(`${path}/{`) && /^\/\{[^}]+\}\/(children|items|nodes)$/.test(entry.path.slice(path.length)) && entry.op.operationId);
  // Several rows saved in one request: PATCH or PUT on the list itself, whose body is a list of rows (bare, or under one key).
  let bulkUpdate: QueryDef["bulkUpdate"];
  for (const entry of all) {
    if (entry.path !== path || (entry.method !== "patch" && entry.method !== "put") || !entry.op.operationId) continue;
    const body = deref(doc, jsonSchemaOf(doc, entry.op.requestBody)).node;
    const isRows = (schema: unknown) => {
      const node = deref(doc, schema).node;
      return (node.type === "array" || Boolean(node.items)) && rowId in ((deref(doc, node.items).node.properties ?? {}) as Json);
    };
    const key = isRows(body) ? "" : Object.keys((body.properties ?? {}) as Json).find((name) => isRows(((body.properties ?? {}) as Json)[name]));
    if (key === undefined) continue;
    bulkUpdate = { operationId: String(entry.op.operationId), method: entry.method === "put" ? "PUT" : "PATCH", path: entry.path, itemsPath: key };
    if (entry.method === "patch") break;
  }
  const creator = all.find((entry) => entry.path === path && entry.method === "post" && entry.op.operationId);
  const editable = itemPath.some((entry) => entry.method === "put" || entry.method === "patch");
  // A row edited in a table is saved through PATCH when the API has one (only the changed cells are sent), through PUT otherwise.
  const updater = [itemPath.find((entry) => entry.method === "patch"), itemPath.find((entry) => entry.method === "put")].find((entry) => entry?.op.operationId);

  if (!("id" in item.fields)) {
    warn("ROW_ID_ASSUMED", `The rows of "${operationId}" have no "id" field; "${rowId}" is used to tell rows apart.`, "Set rowId in the table's api file if another field identifies a row.");
  }

  const query: QueryDef = {
    format: SCHEMA_FORMAT,
    id: operationId,
    api,
    entity: resource,
    kind: "list",
    method: "GET",
    path,
    pagination,
    ...(sort ? { sort } : {}),
    filters,
    ...(searchParam ? { search: { param: searchParam.name } } : {}),
    response: { ...(envelope.name ? { schema: envelope.name } : {}), itemsPath, ...(totalPath ? { totalPath } : {}), ...(totalsPath ? { totalsPath } : {}) },
    rowId,
    ...(remover ? { remove: { operationId: String(remover.op.operationId), path: remover.path } } : {}),
    ...(below ? { children: { operationId: String(below.op.operationId), path: below.path } } : {}),
    ...(bulkUpdate ? { bulkUpdate } : {}),
    ...(creator ? { create: { operationId: String(creator.op.operationId), path: creator.path } } : {}),
    ...(updater ? { update: { operationId: String(updater.op.operationId), method: updater.method === "put" ? ("PUT" as const) : ("PATCH" as const), path: updater.path } } : {}),
  };

  return { resource, tag, model, query, hints: item.hints, filterHints, editable, path, warnings };
}

