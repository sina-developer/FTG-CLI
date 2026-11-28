import type { FieldDef, ModelDef, OperationDef, OperationKind, Shape, TransformStep } from "../../core/types";
import { SCHEMA_FORMAT } from "../../core/version";
import { projectMetaList } from "../project/widgets";
import type { WidgetMeta } from "../../widgets/types";
import { CliError } from "../util/output";
import { camel } from "../util/paths";
import { deref, type Json, type LoadedSpec } from "./load";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
type Method = (typeof METHODS)[number];

export type OperationInfo = {
  operationId: string;
  method: Uppercase<Method>;
  path: string;
  /** The resource: the operation's single tag. */
  tag: string;
  summary: string;
  /** What ftg builds from it. */
  target: "create-form" | "edit-form" | "table" | "row-action" | "none";
  deprecated: boolean;
};

/** Minor-unit digits per currency. Anything not listed uses 2. */
const CURRENCY_EXPONENT: Record<string, number> = {
  IRR: 0, JPY: 0, KRW: 0, VND: 0, IDR: 0, CLP: 0, ISK: 0, HUF: 0, UGX: 0, XAF: 0, XOF: 0,
  BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3, IQD: 3, LYD: 3,
};

export function operationsOf(doc: Json): { path: string; method: Method; op: Json; pathItem: Json }[] {
  const out: { path: string; method: Method; op: Json; pathItem: Json }[] = [];
  for (const [path, item] of Object.entries((doc.paths ?? {}) as Record<string, Json>)) {
    for (const method of METHODS) {
      const op = item?.[method];
      if (op && typeof op === "object") out.push({ path, method, op: op as Json, pathItem: item });
    }
  }
  return out;
}

const SEARCHES = ["q", "search", "query", "keyword", "term"];
const PAGES = ["page", "pageNumber", "pageIndex", "page_number", "p", "offset", "skip"];
const flat = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The list endpoint whose rows are the records a `<base>Id` field points at: a GET on a
 * collection named after it (`category` → GET /categories). Paths with parameters are left
 * out: what goes into them is not known where a form asks for its choices.
 */
export function findListOf(doc: Json, base: string, operationId?: string): { path: string; op: Json; pathItem: Json } | undefined {
  // The spec says which list it is: no guessing from the name.
  if (operationId) return operationsOf(doc).find((entry) => entry.method === "get" && entry.op.operationId === operationId);
  const wanted = [`${base}s`, base.endsWith("y") ? `${base.slice(0, -1)}ies` : "", `${base}es`, base].filter(Boolean).map(flat);
  const candidates = operationsOf(doc)
    .filter((entry) => entry.method === "get" && !entry.path.includes("{") && typeof entry.op.operationId === "string")
    .map((entry) => ({ entry, rank: wanted.indexOf(flat(entry.path.split("/").filter(Boolean).pop() ?? "")) }))
    .filter((candidate) => candidate.rank >= 0)
    // The plural first, then the shorter path (`/categories` before `/admin/categories`).
    .sort((a, b) => a.rank - b.rank || a.entry.path.length - b.entry.path.length);
  return candidates[0]?.entry;
}

/** Whether that list is paged and can be searched: too long for a dropdown, and able to answer a search box. */
function listSearches(doc: Json, base: string, operationId?: string): boolean {
  const list = findListOf(doc, base, operationId);
  if (!list) return false;
  const names = [...((list.pathItem.parameters as unknown[]) ?? []), ...((list.op.parameters as unknown[]) ?? [])]
    .map((entry) => deref(doc, entry).node)
    .filter((node) => node.in === "query")
    .map((node) => String(node.name));
  return names.some((name) => SEARCHES.includes(name)) && names.some((name) => PAGES.includes(name));
}

function hasJsonBody(doc: Json, op: Json): boolean {
  const body = deref(doc, op.requestBody).node;
  return Boolean(body.content && typeof body.content === "object" && Object.keys(body.content as Json).length > 0);
}

/** Every operation in the spec with what ftg can build from it, in spec order. */
export function listOperations(spec: LoadedSpec): OperationInfo[] {
  return operationsOf(spec.doc).map(({ path, method, op }) => {
    const itemPath = /\{[^}]+\}$/.test(path);
    let target: OperationInfo["target"] = "none";
    if (method === "post" && hasJsonBody(spec.doc, op)) target = "create-form";
    else if ((method === "put" || method === "patch") && hasJsonBody(spec.doc, op)) target = "edit-form";
    else if (method === "get" && !itemPath) target = "table";
    else if (method === "delete") target = "row-action";
    const tags = Array.isArray(op.tags) ? (op.tags as unknown[]) : [];
    return {
      operationId: String(op.operationId ?? ""),
      method: method.toUpperCase() as Uppercase<Method>,
      path,
      tag: String(tags[0] ?? "Untagged"),
      summary: String(op.summary ?? ""),
      target,
      deprecated: op.deprecated === true,
    };
  });
}

/** Presentation facts read from the spec. They belong to the View, so they stay out of the Model. */
export type FieldHints = {
  title?: string;
  description?: string;
  enumLabels?: Record<string, string>;
  /** `x-depends-on`: fields whose value decides this field's choices (a city depends on its country). */
  dependsOn?: string[];
  /** `x-options-from`: operationId of the list the records this field points at come from. */
  optionsFrom?: string;
  /** The same hints for the fields of an object, or of the items of a list. */
  inner?: Record<string, FieldHints>;
};

type Converted = { def: FieldDef; hints: FieldHints };

export function convert(doc: Json, schemaNode: unknown, required: boolean, depth = 0): Converted {
  const { node: resolved, name } = deref(doc, schemaNode);
  let node = resolved;

  // `allOf` with one object (a common way to attach a description to a $ref) is merged.
  if (Array.isArray(node.allOf)) {
    const merged: Json = { ...node };
    delete merged.allOf;
    const properties: Json = {};
    const requiredNames: string[] = [];
    let refName = name;
    for (const part of node.allOf as unknown[]) {
      const sub = deref(doc, part);
      refName ??= sub.name;
      Object.assign(properties, (sub.node.properties as Json) ?? {});
      requiredNames.push(...((sub.node.required as string[]) ?? []));
      for (const [key, value] of Object.entries(sub.node)) {
        if (key !== "properties" && key !== "required" && !(key in merged)) merged[key] = value;
      }
    }
    if (Object.keys(properties).length > 0) {
      merged.properties = { ...properties, ...((node.properties as Json) ?? {}) };
      merged.required = [...new Set([...requiredNames, ...((node.required as string[]) ?? [])])];
    }
    node = merged;
    return finish(doc, node, refName, required, depth);
  }
  return finish(doc, node, name, required, depth);
}

function finish(doc: Json, node: Json, name: string | undefined, required: boolean, depth: number): Converted {
  // 3.1 writes nullability as a type list, 3.0 as `nullable: true`.
  const types = Array.isArray(node.type) ? (node.type as string[]) : node.type ? [String(node.type)] : [];
  const nullable = types.includes("null") || node.nullable === true;
  const rawType = types.find((type) => type !== "null") ?? (node.properties ? "object" : node.enum ? "string" : "string");
  /** Titles and labels of the fields inside an object or the items of a list. */
  let inner: Record<string, FieldHints> | undefined;
  const format = typeof node.format === "string" ? node.format : undefined;

  const def: FieldDef = { type: "string", required };
  if (nullable) def.nullable = true;
  if (node.readOnly === true) def.readOnly = true;
  if (node.writeOnly === true) def.writeOnly = true;

  if (Array.isArray(node.enum)) {
    def.type = "enum";
    def.values = (node.enum as unknown[]).filter((value) => value !== null).map(String);
    if (name) def.enumName = name;
  } else if (rawType === "string") {
    if (format === "date") def.type = "date";
    else if (format === "date-time") def.type = "datetime";
    else {
      def.type = "string";
      if (format) def.format = format;
    }
  } else if (rawType === "integer" || rawType === "number") {
    def.type = rawType;
    if (format) def.format = format;
  } else if (rawType === "boolean") {
    def.type = "boolean";
  } else if (rawType === "array") {
    def.type = "array";
    if (node.items && depth < 4) {
      const items = convert(doc, node.items, true, depth + 1);
      def.items = items.def;
      inner = items.hints.inner;
    }
  } else if (rawType === "object") {
    def.type = "object";
    if (depth < 4) {
      const shape = shapeFields(doc, node, depth + 1);
      def.fields = shape.fields;
      inner = shape.hints;
    }
    // An object with free keys (a map): `additionalProperties` says what each value is.
    const extra = node.additionalProperties;
    if (extra !== undefined && extra !== false && Object.keys(def.fields ?? {}).length === 0 && depth < 4) {
      def.additional = extra === true ? { type: "string", required: true } : convert(doc, extra, true, depth + 1).def;
    }
  }

  for (const key of ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"] as const) {
    if (typeof node[key] === "number") def[key] = node[key] as number;
  }
  if (typeof node.pattern === "string") def.pattern = node.pattern;

  const money = node["x-money"] as Json | undefined;
  if (money && typeof money === "object") {
    const currency = typeof money.currency === "string" ? money.currency : undefined;
    def.money = {
      unit: money.unit === "major" ? "major" : "minor",
      ...(currency ? { currency } : {}),
      ...(typeof money.currencyField === "string" ? { currencyField: money.currencyField } : {}),
      exponent: currency ? (CURRENCY_EXPONENT[currency] ?? 2) : 2,
    };
  }
  if (node.example !== undefined) def.example = node.example;

  const hints: FieldHints = {};
  if (inner && Object.values(inner).some((entry) => Object.keys(entry).length > 0)) hints.inner = inner;
  if (typeof node.title === "string") hints.title = node.title;
  if (typeof node.description === "string") hints.description = node.description;
  const labels = node["x-enum-labels"];
  if (labels && typeof labels === "object") hints.enumLabels = labels as Record<string, string>;
  // A list of an enum carries the labels on its items.
  const itemLabels = def.type === "array" && node.items ? deref(doc, node.items).node["x-enum-labels"] : undefined;
  if (!hints.enumLabels && itemLabels && typeof itemLabels === "object") hints.enumLabels = itemLabels as Record<string, string>;
  const dependsOn = node["x-depends-on"];
  const parents = (Array.isArray(dependsOn) ? dependsOn : typeof dependsOn === "string" ? [dependsOn] : []).filter((entry): entry is string => typeof entry === "string" && entry !== "");
  if (parents.length > 0) hints.dependsOn = parents;
  if (typeof node["x-options-from"] === "string" && node["x-options-from"] !== "") hints.optionsFrom = node["x-options-from"];
  const file = node["x-file"];
  if (file && typeof file === "object") {
    const { accept, maxBytes } = file as { accept?: unknown; maxBytes?: unknown };
    const kinds = (Array.isArray(accept) ? accept : typeof accept === "string" ? [accept] : []).filter((entry): entry is string => typeof entry === "string" && entry !== "");
    def.file = { ...(kinds.length > 0 ? { accept: kinds } : {}), ...(typeof maxBytes === "number" && maxBytes > 0 ? { maxBytes } : {}) };
  }
  return { def, hints };
}

export function shapeFields(doc: Json, schemaNode: unknown, depth = 0): { fields: Record<string, FieldDef>; hints: Record<string, FieldHints>; name?: string } {
  const { node, name } = deref(doc, schemaNode);
  const merged = Array.isArray(node.allOf) ? mergeAllOf(doc, node) : node;
  const requiredNames = new Set((merged.required as string[]) ?? []);
  const fields: Record<string, FieldDef> = {};
  const hints: Record<string, FieldHints> = {};
  for (const [key, value] of Object.entries((merged.properties ?? {}) as Json)) {
    const converted = convert(doc, value, requiredNames.has(key), depth);
    fields[key] = converted.def;
    hints[key] = converted.hints;
  }
  return { fields, hints, name };
}

function mergeAllOf(doc: Json, node: Json): Json {
  const properties: Json = {};
  const required: string[] = [];
  for (const part of node.allOf as unknown[]) {
    const sub = deref(doc, part).node;
    const flat = Array.isArray(sub.allOf) ? mergeAllOf(doc, sub) : sub;
    Object.assign(properties, (flat.properties as Json) ?? {});
    required.push(...((flat.required as string[]) ?? []));
  }
  return {
    ...node,
    properties: { ...properties, ...((node.properties as Json) ?? {}) },
    required: [...new Set([...required, ...((node.required as string[]) ?? [])])],
  };
}

export function jsonSchemaOf(doc: Json, container: unknown): unknown {
  const content = (deref(doc, container).node.content ?? {}) as Record<string, Json>;
  const media = content["application/json"] ?? Object.values(content)[0];
  return media?.schema;
}

export function successResponse(doc: Json, op: Json): unknown {
  const responses = (op.responses ?? {}) as Record<string, unknown>;
  const status = Object.keys(responses).find((code) => /^2\d\d$/.test(code) && jsonSchemaOf(doc, responses[code]));
  return status ? jsonSchemaOf(doc, responses[status]) : undefined;
}

/**
 * Picks the default widget for a field: the highest `match` score, the first one on a tie.
 * `prefer` is the project's `defaultWidgets`: the widget picked is swapped for the one named there,
 * as long as that one can hold the field.
 */
export function pickWidget(field: FieldDef, name: string, metas: WidgetMeta[] = projectMetaList(), prefer?: Record<string, string>): WidgetMeta {
  let best: WidgetMeta | undefined;
  let bestScore = 0;
  for (const meta of metas) {
    const score = meta.match(field, name);
    if (score > bestScore) {
      best = meta;
      bestScore = score;
    }
  }
  if (!best) throw new Error(`No widget matches field "${name}" (${field.type}).`);
  const swapped = prefer?.[best.name];
  if (swapped && swapped !== best.name) {
    const meta = metas.find((entry) => entry.name === swapped);
    if (meta) return meta.types && !meta.types.includes(field.type) ? best : meta;
    // A widget of the project: it stands in for the one it replaces, with the same empty value and transforms.
    return { ...best, name: swapped };
  }
  return best;
}

export type Diagnostic = { code: string; message: string; fix?: string; field?: string; operation?: string };

export type ResourceIR = {
  /** camelCase resource name, from the tag. */
  resource: string;
  tag: string;
  /** The entity schema: the read shape and nothing else. */
  model: ModelDef;
  /** The API contract of each chosen operation, by operationId. */
  operations: Record<string, OperationDef>;
  /** Per operation, per write field. */
  hints: Record<string, Record<string, FieldHints>>;
  warnings: Diagnostic[];
  /** Write fields with no source in the read shape, per operation. A transform must be written by hand. */
  unpaired: Record<string, string[]>;
  /** The project's `defaultWidgets`, so every part of a generation picks the same widget for a field. */
  defaultWidgets?: Record<string, string>;
};

/** Builds the Model of one entity and the API contract of each chosen operation. Deterministic: same spec, same output. */
export function buildResource(spec: LoadedSpec, tag: string, operationIds: string[], api: string, options: { defaultWidgets?: Record<string, string> } = {}): ResourceIR {
  const prefer = options.defaultWidgets;
  const doc = spec.doc;
  const all = operationsOf(doc);
  const resource = camel(tag);
  const warnings: Diagnostic[] = [];
  const unpaired: Record<string, string[]> = {};
  const hints: ResourceIR["hints"] = {};
  const operations: Record<string, OperationDef> = {};
  let read: Shape | undefined;

  // Stable order: as listed in the spec, not as selected.
  const ordered = all.filter((entry) => operationIds.includes(String(entry.op.operationId)));
  for (const id of operationIds) {
    if (!ordered.some((entry) => entry.op.operationId === id)) {
      throw new CliError({
        code: "OPERATION_NOT_FOUND",
        message: `The spec has no operation "${id}".`,
        fix: `Use one of: ${all.map((entry) => entry.op.operationId).filter(Boolean).join(", ")}`,
        operation: id,
      });
    }
  }

  for (const { path, method, op } of ordered) {
    const operationId = String(op.operationId);
    if (method !== "post" && method !== "put" && method !== "patch") {
      throw new CliError({
        code: "OPERATION_NOT_A_FORM",
        message: `"${operationId}" is ${method.toUpperCase()} ${path}; forms are generated from POST, PUT and PATCH.`,
        fix: "Pick a POST (create) or PUT/PATCH (edit) operation.",
        operation: operationId,
      });
    }
    const bodySchema = jsonSchemaOf(doc, op.requestBody);
    if (!bodySchema) {
      throw new CliError({
        code: "OPERATION_NO_BODY",
        message: `"${operationId}" has no JSON request body, so there is nothing to build a form from.`,
        fix: "Add a requestBody that references a named schema (see docs/openapi-backend-rules.md in the ftg package, section 4).",
        operation: operationId,
      });
    }
    // An endpoint that takes files with its fields: the body travels as form data.
    const media = (deref(doc, op.requestBody).node.content ?? {}) as Record<string, unknown>;
    const multipart = !("application/json" in media) && "multipart/form-data" in media;
    const body = deref(doc, bodySchema).node;
    if ((body.oneOf || body.anyOf) && !body.properties) {
      throw new CliError({
        code: "OPERATION_UNION_BODY",
        message: `"${operationId}" has a oneOf/anyOf request body; a form cannot know which fields to show.`,
        fix: "Use separate endpoints or a single object schema (see docs/openapi-backend-rules.md in the ftg package, section 12).",
        operation: operationId,
      });
    }

    const write = shapeFields(doc, bodySchema);
    if (!write.name) {
      warnings.push({
        code: "INLINE_SCHEMA",
        operation: operationId,
        message: `"${operationId}" has an inline request body schema.`,
        fix: "Reference a named schema in components/schemas so generated types keep stable names.",
      });
    }
    hints[operationId] = write.hints;

    const kind: OperationKind = method === "post" ? "create" : method === "put" ? "update" : "patch";
    const responseSchema = successResponse(doc, op);
    const responseName = responseSchema ? deref(doc, responseSchema).name : undefined;

    // The read shape: the paired GET for edits, the operation's own response for creates.
    let readSchema: unknown = responseSchema;
    let readOperation: OperationDef["readOperation"];
    if (kind !== "create") {
      const getter = all.find((entry) => entry.path === path && entry.method === "get");
      if (getter) {
        readOperation = { operationId: String(getter.op.operationId), path };
        readSchema = successResponse(doc, getter.op) ?? responseSchema;
      } else {
        warnings.push({
          code: "NO_READ_OPERATION",
          operation: operationId,
          message: `"${operationId}" has no matching GET ${path}, so the edit form cannot load its values.`,
          fix: `Add GET ${path} to the spec, or pass the record to <FtgForm initial={...}>.`,
        });
      }
    }
    const readShape = readSchema ? shapeFields(doc, readSchema) : undefined;
    if (readShape && (!read || kind !== "create")) {
      read = { ...(readShape.name ? { schema: readShape.name } : {}), fields: readShape.fields };
    }
    const readFields = readShape?.fields ?? {};

    const toForm: TransformStep[] = [];
    const toWrite: TransformStep[] = [];
    const missing: string[] = [];
    /** Fields that exist only to be sent back (a version): a PATCH sends them even when nothing else of them changed. */
    const carried: string[] = [];

    for (const [name, field] of Object.entries(write.fields)) {
      // `<name>Id` in the write shape pairs with `<name>` in the read shape.
      const relationName = name.endsWith("Id") ? name.slice(0, -2) : undefined;
      const related = relationName ? readFields[relationName] : undefined;
      if (relationName && related?.type === "object" && related.fields?.id) {
        const relatedSchema = readSchema
          ? deref(doc, ((deref(doc, readSchema).node.properties ?? {}) as Json)[relationName]).name
          : undefined;
        field.relation = {
          readField: relationName,
          idKey: "id",
          ...(related.fields.name ? { labelKey: "name" } : related.fields.title ? { labelKey: "title" } : {}),
          ...(relatedSchema ? { schema: relatedSchema } : {}),
          // A long list that can be searched gets a search box in place of a dropdown of its first page.
          ...(write.hints[name]?.optionsFrom ? { list: write.hints[name]?.optionsFrom } : {}),
          ...(listSearches(doc, relationName, write.hints[name]?.optionsFrom) ? { lookup: true } : {}),
        };
      }

      // `<name>Ids` in the write shape pairs with a list of references in the read shape (`roleIds` with `roles`).
      if (!field.relation && field.type === "array" && /Ids$/.test(name) && field.items && field.items.type !== "object") {
        const base = name.slice(0, -3);
        const listName = [`${base}s`, base.endsWith("y") ? `${base.slice(0, -1)}ies` : "", `${base}es`, base].find((candidate) => candidate !== "" && readFields[candidate]?.type === "array" && readFields[candidate]?.items?.type === "object" && readFields[candidate]?.items?.fields?.id);
        const item = listName ? readFields[listName]?.items?.fields : undefined;
        if (listName && item) {
          field.relation = { readField: listName, idKey: "id", ...(item.name ? { labelKey: "name" } : item.title ? { labelKey: "title" } : {}), many: true };
        }
      }

      const widget = pickWidget(field, name, undefined, prefer);
      const extra = widget.transforms?.(name, field) ?? {};
      if (widget.hidden) carried.push(name);

      if (kind !== "create") {
        if (field.relation) {
          toForm.push({ kind: field.relation.many ? "nestedIds" : "nestedId", field: name, from: field.relation.readField, idKey: field.relation.idKey });
        } else if (name in readFields) {
          toForm.push({ kind: "copy", field: name });
        } else {
          missing.push(name);
        }
        if (field.relation || name in readFields) toForm.push(...(extra.toForm ?? []));
      }

      toWrite.push(...(extra.toWrite ?? []));
      // An object drawn field by field gets the form's steps for each of its fields, like one line of a list.
      if (widget.name === "group" && field.type === "object") {
        const innerRead = readFields[name]?.fields ?? {};
        const innerToForm: TransformStep[] = [];
        const innerToWrite: TransformStep[] = [];
        for (const [sub, subField] of Object.entries(field.fields ?? {})) {
          const subExtra = pickWidget(subField, sub, undefined, prefer).transforms?.(sub, subField) ?? {};
          if (kind !== "create" && sub in innerRead) innerToForm.push({ kind: "copy", field: sub }, ...(subExtra.toForm ?? []));
          innerToWrite.push(...(subExtra.toWrite ?? []));
          if (subField.type !== "boolean") innerToWrite.push({ kind: "emptyToNull", field: sub, ...(subField.nullable ? { nullable: true } : {}), ...(subField.required ? { required: true } : {}) });
        }
        if (kind !== "create" && name in readFields) toForm.push({ kind: "fields", field: name, steps: innerToForm });
        toWrite.push({ kind: "fields", field: name, steps: innerToWrite, ...(field.nullable ? { nullable: true } : {}), ...(field.required ? { required: true } : {}) });
      }
      // A list of lines gets the same steps as the form itself, applied to the fields of each line.
      if (field.type === "array" && field.items?.type === "object") {
        const lineRead = readFields[name]?.items?.fields ?? {};
        const lineToForm: TransformStep[] = [];
        const lineToWrite: TransformStep[] = [];
        for (const [sub, subField] of Object.entries(field.items.fields ?? {})) {
          const subRelation = sub.endsWith("Id") ? sub.slice(0, -2) : undefined;
          const subRelated = subRelation ? lineRead[subRelation] : undefined;
          if (subRelation && subRelated?.type === "object" && subRelated.fields?.id) {
            subField.relation = { readField: subRelation, idKey: "id", ...(subRelated.fields.name ? { labelKey: "name" } : subRelated.fields.title ? { labelKey: "title" } : {}) };
          }
          const subExtra = pickWidget(subField, sub, undefined, prefer).transforms?.(sub, subField) ?? {};
          if (kind !== "create") {
            if (subField.relation) lineToForm.push({ kind: "nestedId", field: sub, from: subField.relation.readField, idKey: subField.relation.idKey });
            else if (sub in lineRead) lineToForm.push({ kind: "copy", field: sub });
            if (subField.relation || sub in lineRead) lineToForm.push(...(subExtra.toForm ?? []));
          }
          lineToWrite.push(...(subExtra.toWrite ?? []));
          // A list inside a line: the same clean-up for the fields of each of its items.
          if (subField.type === "array" && subField.items?.type === "object") {
            const innerRead = lineRead[sub]?.items?.fields ?? {};
            const innerToForm: TransformStep[] = [];
            const innerToWrite: TransformStep[] = [];
            for (const [deep, deepField] of Object.entries(subField.items.fields ?? {})) {
              const deepExtra = pickWidget(deepField, deep, undefined, prefer).transforms?.(deep, deepField) ?? {};
              if (kind !== "create" && deep in innerRead) innerToForm.push({ kind: "copy", field: deep }, ...(deepExtra.toForm ?? []));
              innerToWrite.push(...(deepExtra.toWrite ?? []));
              if (deepField.type !== "boolean") innerToWrite.push({ kind: "emptyToNull", field: deep, ...(deepField.nullable ? { nullable: true } : {}), ...(deepField.required ? { required: true } : {}) });
            }
            if (kind !== "create" && sub in lineRead) lineToForm.push({ kind: "items", field: sub, steps: innerToForm });
            lineToWrite.push({ kind: "items", field: sub, steps: innerToWrite });
          }
          if (subField.type !== "boolean") {
            lineToWrite.push({ kind: "emptyToNull", field: sub, ...(subField.nullable ? { nullable: true } : {}), ...(subField.required ? { required: true } : {}) });
          }
        }
        if (kind !== "create" && name in readFields) toForm.push({ kind: "items", field: name, steps: lineToForm });
        toWrite.push({ kind: "items", field: name, steps: lineToWrite });
      }
      if (field.type !== "boolean") {
        toWrite.push({
          kind: "emptyToNull",
          field: name,
          ...(field.nullable ? { nullable: true } : {}),
          ...(field.required ? { required: true } : {}),
        });
      }
    }

    if (missing.length > 0) {
      unpaired[operationId] = missing;
      for (const name of missing) {
        warnings.push({
          code: "UNPAIRED_FIELD",
          operation: operationId,
          field: name,
          message: `"${name}" is in the write shape of "${operationId}" but has no matching field in the read shape; the edit form starts with it empty.`,
          fix: `Add a toForm transform for "${name}" in the feature's api file (<feature>.api.ts), or name the fields so they pair (see docs/openapi-backend-rules.md in the ftg package, section 8).`,
        });
      }
    }

    const responses = Object.keys((op.responses ?? {}) as Json);
    const validationErrorStatus = responses.filter((code) => code === "400" || code === "422").map(Number);

    operations[operationId] = {
      format: SCHEMA_FORMAT,
      id: operationId,
      api,
      entity: resource,
      kind,
      method: method.toUpperCase() as OperationDef["method"],
      path,
      write: { ...(write.name ? { schema: write.name } : {}), fields: write.fields },
      ...(responseName ? { response: responseName } : {}),
      ...(readOperation ? { readOperation } : {}),
      toForm,
      toWrite,
      ...(multipart ? { encoding: "multipart" as const } : {}),
      ...(validationErrorStatus.length > 0 ? { validationErrorStatus } : {}),
      // A PATCH changes what it is given and leaves the rest: only what the user changed is sent.
      ...(kind === "patch" ? { partial: true, ...(carried.length > 0 ? { alwaysSend: carried } : {}) } : {}),
    };
  }

  return {
    resource,
    tag,
    model: { format: SCHEMA_FORMAT, entity: resource, ...(read?.schema ? { schema: read.schema } : {}), fields: read?.fields ?? {} },
    operations,
    hints,
    warnings,
    unpaired,
    ...(prefer && Object.keys(prefer).length > 0 ? { defaultWidgets: prefer } : {}),
  };
}
