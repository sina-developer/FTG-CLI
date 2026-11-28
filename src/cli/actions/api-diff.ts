import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { QueryDef } from "../../core/table-types";
import type { FieldDef, ModelDef, OperationDef } from "../../core/types";
import { buildResource, operationsOf } from "../openapi/ir";
import { buildList } from "../openapi/list";
import { loadSpec, type LoadedSpec } from "../openapi/load";
import { findProjectRoot, importProjectModule, loadConfig } from "../project/config";
import { findFiles } from "../project/layout";
import { CliError, EXIT, type CommandResult } from "../util/output";
import { relativePosix } from "../util/paths";
import type { SourceFile } from "./generate";

export type ApiChange = {
  entity: string;
  /** The endpoint the change is in; left out for a change to the entity's own fields. */
  operation?: string;
  /** What it touches: a form's request, a table's list, or the fields of the entity. */
  where: "form" | "table" | "entity";
  field?: string;
  code:
    | "OPERATION_REMOVED"
    | "ENDPOINT_MOVED"
    | "FIELD_ADDED"
    | "FIELD_REMOVED"
    | "FIELD_CHANGED"
    | "PAGING_CHANGED"
    | "SORT_CHANGED"
    | "FILTER_ADDED"
    | "FILTER_REMOVED"
    | "RESPONSE_CHANGED"
    | "ENDPOINT_ADDED"
    | "ENDPOINT_GONE";
  message: string;
  /**
   * Whether what is generated today stops working against the new spec until it is generated
   * again: a field it sends is gone, a field it does not send is now required, an endpoint moved.
   */
  breaking: boolean;
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object";
const show = (value: unknown) => (value === undefined ? "not set" : Array.isArray(value) ? `[${value.join(", ")}]` : JSON.stringify(value));

/** What differs between two versions of one field, in words. Empty when they are the same. */
export function fieldChanges(before: FieldDef, after: FieldDef): { text: string; breaking: boolean }[] {
  const out: { text: string; breaking: boolean }[] = [];
  if (before.type !== after.type) out.push({ text: `type ${before.type} → ${after.type}`, breaking: true });
  if (before.required !== after.required) out.push({ text: after.required ? "now required" : "no longer required", breaking: after.required });
  if ((before.nullable ?? false) !== (after.nullable ?? false)) out.push({ text: after.nullable ? "may now be null" : "may no longer be null", breaking: !after.nullable });
  if (before.format !== after.format) out.push({ text: `format ${show(before.format)} → ${show(after.format)}`, breaking: false });
  const was = new Set(before.values ?? []);
  const is = new Set(after.values ?? []);
  const gone = [...was].filter((value) => !is.has(value));
  const added = [...is].filter((value) => !was.has(value));
  if (gone.length > 0) out.push({ text: `choices removed: ${gone.join(", ")}`, breaking: true });
  if (added.length > 0) out.push({ text: `choices added: ${added.join(", ")}`, breaking: false });
  for (const key of ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "pattern"] as const) {
    if (before[key] !== after[key]) {
      // A tighter limit refuses values the form still lets through until it is generated again.
      const tighter = after[key] !== undefined && (before[key] === undefined || (key.startsWith("min") ? Number(after[key]) > Number(before[key]) : key === "pattern" ? true : Number(after[key]) < Number(before[key])));
      out.push({ text: `${key} ${show(before[key])} → ${show(after[key])}`, breaking: tighter });
    }
  }
  if (JSON.stringify(before.money ?? null) !== JSON.stringify(after.money ?? null)) out.push({ text: "money unit or currency changed", breaking: true });
  if (JSON.stringify(before.relation ?? null) !== JSON.stringify(after.relation ?? null)) out.push({ text: "what it points at changed", breaking: false });
  if (before.type === after.type && (before.type === "object" || before.type === "array")) {
    const inner = (field: FieldDef) => (field.type === "array" ? field.items?.fields : field.fields) ?? {};
    for (const change of shapeChanges(inner(before), inner(after))) out.push({ text: `${change.field}: ${change.text}`, breaking: change.breaking });
  }
  return out;
}

/** Fields added, removed and changed between two shapes. `sent` says the shape is a request body, where a new required field breaks what is sent today. */
export function shapeChanges(before: Record<string, FieldDef>, after: Record<string, FieldDef>, sent = true): { field: string; code: "FIELD_ADDED" | "FIELD_REMOVED" | "FIELD_CHANGED"; text: string; breaking: boolean }[] {
  const out: ReturnType<typeof shapeChanges> = [];
  for (const [name, field] of Object.entries(after)) {
    const old = before[name];
    if (!old) out.push({ field: name, code: "FIELD_ADDED", text: `added (${field.type}${field.required ? ", required" : ""})`, breaking: sent && field.required });
    else for (const change of fieldChanges(old, field)) out.push({ field: name, code: "FIELD_CHANGED", text: change.text, breaking: change.breaking });
  }
  for (const name of Object.keys(before)) if (!after[name]) out.push({ field: name, code: "FIELD_REMOVED", text: "removed", breaking: true });
  return out;
}

async function exported<T>(file: string, projectRoot: string, is: (value: Record<string, unknown>) => boolean): Promise<T | undefined> {
  if (!existsSync(file)) return undefined;
  try {
    const module = await importProjectModule(file, projectRoot);
    return Object.values(module).find((value) => isObject(value) && is(value)) as T | undefined;
  } catch {
    return undefined;
  }
}

/**
 * What changed in the API since the forms and tables were generated: the spec as it is now
 * (or another file given with `--from`) against the contracts on disk (`*.api.gen.ts`,
 * `*.model.gen.ts`). Nothing is written; it says what generating again would change, and what
 * would be broken until then.
 */
export async function runApiDiff(options: { cwd: string; from?: string; entity?: string; exitCode?: boolean }): Promise<CommandResult> {
  const projectRoot = findProjectRoot(options.cwd);
  const loaded = await loadConfig(projectRoot);
  const rel = (absolute: string) => relativePosix(projectRoot, absolute);
  const sources = [...new Set(loaded.layout.scanRoots.flatMap((scanRoot) => findFiles(scanRoot, [".source.json"])))].sort();
  const changes: ApiChange[] = [];
  const specs = new Map<string, LoadedSpec>();
  const checked: { entity: string; spec: string; recorded: string; current: string; operations: number }[] = [];
  let entities = 0;

  for (const sourceFile of sources) {
    let source: SourceFile;
    try {
      source = JSON.parse(readFileSync(sourceFile, "utf8")) as SourceFile;
    } catch {
      continue;
    }
    const entity = source.resource;
    if (options.entity && options.entity !== entity) continue;
    entities += 1;
    const specSource = options.from ?? source.spec.source;
    let spec = specs.get(specSource);
    if (!spec) {
      spec = await loadSpec(specSource, projectRoot);
      specs.set(specSource, spec);
    }
    checked.push({ entity, spec: specSource, recorded: source.spec.hash, current: spec.hash, operations: Object.keys(source.operations ?? {}).length });
    const all = operationsOf(spec.doc);
    const tagOf = (operationId: string) => {
      const found = all.find((entry) => entry.op.operationId === operationId);
      const tags = found && Array.isArray(found.op.tags) ? (found.op.tags as unknown[]) : [];
      return found ? String(tags[0] ?? "Untagged") : undefined;
    };
    const dir = path.dirname(sourceFile);
    const folder = path.basename(sourceFile, ".source.json");
    let freshModel: ModelDef | undefined;

    for (const [id, entry] of Object.entries(source.operations ?? {})) {
      const tag = tagOf(id);
      const where = entry.kind === "list" ? "table" : "form";
      if (!tag) {
        changes.push({ entity, operation: id, where, code: "OPERATION_REMOVED", message: `"${id}" is no longer in the spec; its ${where} (${entry.feature}) cannot be generated again.`, breaking: true });
        continue;
      }
      const schema = path.resolve(projectRoot, entry.kind === "list" ? (entry.table ?? "") : entry.form);
      const genFile = path.join(path.dirname(path.dirname(schema)), "api", `${entry.feature}.api.gen.ts`);
      try {
        if (entry.kind === "list") {
          const before = await exported<QueryDef>(genFile, projectRoot, (value) => "pagination" in value && "rowId" in value);
          const after = buildList(spec, id, source.api);
          freshModel ??= after.model;
          if (!before) continue;
          const now = after.query;
          if (before.path !== now.path) changes.push({ entity, operation: id, where, code: "ENDPOINT_MOVED", message: `The list moved from ${before.path} to ${now.path}.`, breaking: true });
          if (JSON.stringify(before.pagination) !== JSON.stringify(now.pagination)) changes.push({ entity, operation: id, where, code: "PAGING_CHANGED", message: `It pages differently: ${JSON.stringify(before.pagination)} → ${JSON.stringify(now.pagination)}.`, breaking: true });
          if (JSON.stringify(before.response) !== JSON.stringify(now.response)) changes.push({ entity, operation: id, where, code: "RESPONSE_CHANGED", message: `Where the rows and the total are in the answer changed: ${JSON.stringify(before.response)} → ${JSON.stringify(now.response)}.`, breaking: true });
          const sortedBy = (query: QueryDef) => Object.keys(query.sort?.fields ?? {});
          const lostSort = sortedBy(before).filter((name) => !sortedBy(now).includes(name));
          const newSort = sortedBy(now).filter((name) => !sortedBy(before).includes(name));
          if (lostSort.length > 0) changes.push({ entity, operation: id, where, code: "SORT_CHANGED", message: `It can no longer sort by: ${lostSort.join(", ")}.`, breaking: true });
          if (newSort.length > 0) changes.push({ entity, operation: id, where, code: "SORT_CHANGED", message: `It can now sort by: ${newSort.join(", ")}.`, breaking: false });
          for (const name of Object.keys(now.filters)) if (!before.filters[name]) changes.push({ entity, operation: id, where, field: name, code: "FILTER_ADDED", message: `New filter "${name}".`, breaking: false });
          for (const name of Object.keys(before.filters)) if (!now.filters[name]) changes.push({ entity, operation: id, where, field: name, code: "FILTER_REMOVED", message: `Filter "${name}" is gone; the table still sends it.`, breaking: true });
          if (Boolean(before.search) !== Boolean(now.search)) changes.push({ entity, operation: id, where, code: now.search ? "FILTER_ADDED" : "FILTER_REMOVED", message: now.search ? "It can now be searched." : "It can no longer be searched; the table still sends the search.", breaking: !now.search });
          for (const part of ["remove", "update", "create", "children", "bulkUpdate"] as const) {
            if (Boolean(before[part]) === Boolean(now[part])) continue;
            const what = { remove: "DELETE for a row", update: "an endpoint that saves a row", create: "a POST for the list", children: "an endpoint for the rows under a row", bulkUpdate: "an endpoint that saves many rows" }[part];
            changes.push({ entity, operation: id, where, code: now[part] ? "ENDPOINT_ADDED" : "ENDPOINT_GONE", message: now[part] ? `The API now has ${what}.` : `The API no longer has ${what}.`, breaking: !now[part] });
          }
        } else {
          const before = await exported<OperationDef>(genFile, projectRoot, (value) => "write" in value && "method" in value);
          const ir = buildResource(spec, tag, [id], source.api, { defaultWidgets: loaded.config.defaultWidgets });
          const now = ir.operations[id];
          if (ir.model.fields && Object.keys(ir.model.fields).length > 0) freshModel ??= ir.model;
          if (!before || !now) continue;
          if (before.method !== now.method || before.path !== now.path) changes.push({ entity, operation: id, where, code: "ENDPOINT_MOVED", message: `The endpoint changed from ${before.method} ${before.path} to ${now.method} ${now.path}.`, breaking: true });
          if ((before.encoding ?? "json") !== (now.encoding ?? "json")) changes.push({ entity, operation: id, where, code: "ENDPOINT_MOVED", message: `The request body is now sent as ${now.encoding === "multipart" ? "form data" : "JSON"}.`, breaking: true });
          for (const change of shapeChanges(before.write.fields, now.write.fields)) {
            changes.push({ entity, operation: id, where, field: change.field, code: change.code, message: `"${change.field}" ${change.text}.`, breaking: change.breaking });
          }
        }
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        changes.push({ entity, operation: id, where, code: "OPERATION_REMOVED", message: `"${id}" can no longer be read from the spec: ${error.problem.message}`, breaking: true });
      }
    }

    // The entity's own fields: what rows and records look like.
    const oldModel = await exported<ModelDef>(path.join(dir, `${folder}.model.gen.ts`), projectRoot, (value) => typeof value.entity === "string" && isObject(value.fields) && !("write" in value));
    if (oldModel && freshModel) {
      for (const change of shapeChanges(oldModel.fields, freshModel.fields, false)) {
        changes.push({ entity, where: "entity", field: change.field, code: change.code, message: `"${change.field}" ${change.text}.`, breaking: change.breaking });
      }
    }
  }

  if (entities === 0) {
    throw new CliError({ code: options.entity ? "ENTITY_NOT_FOUND" : "NOTHING_GENERATED", message: options.entity ? `No generated entity named "${options.entity}".` : "This project has no generated forms or tables to compare with a spec.", fix: "Generate something first: `ftg create`." });
  }
  const breaking = changes.filter((change) => change.breaking).length;
  const result: CommandResult = {
    ok: true,
    command: "api diff",
    specs: checked.map((entry) => ({ ...entry, changed: entry.recorded !== entry.current })),
    changes,
    summary: { total: changes.length, breaking, other: changes.length - breaking },
    upToDate: changes.length === 0,
    files: sources.map(rel),
  };
  // For a CI gate: a difference is a failed check.
  if (options.exitCode && changes.length > 0) result.exitCode = EXIT.validation;
  return result;
}
