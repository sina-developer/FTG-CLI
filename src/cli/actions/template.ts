import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ColumnView, TableDef, TableFeatureUse, RowAction } from "../../core/table-types";
import {
  candidatesFor,
  checkTemplate,
  fromTemplate,
  latestVersion,
  templateRecord,
  templateVersions,
  type ColumnSlot,
  type FieldSlot,
  type FormTemplateDef,
  type FormUse,
  type ParamValue,
  type TableTemplateDef,
  type TableUse,
  type TemplateDef,
  type TemplateParam,
  type TemplateRecord,
} from "../../core/template";
import type { Condition, FieldType, FieldView, FormDef, Rule } from "../../core/types";
import { PACKAGE_NAME, SCHEMA_FORMAT } from "../../core/version";
import { tableFeatureMetaByName } from "../../table-features/metas";
import { findProjectRoot, importProjectModule, loadConfig, type LoadedConfig } from "../project/config";
import { findFiles, importSpecifier } from "../project/layout";
import { CliError, EXIT, type CommandResult, type Problem } from "../util/output";
import { camel, pascal, relativePosix } from "../util/paths";
import { printTs, raw } from "../util/print-ts";
import { commit, plan, type PlannedFile } from "../write";

export type FoundTemplate = { file: string; rel: string; exportName: string; template: TemplateDef };
export type FoundSchema = {
  file: string;
  rel: string;
  exportName: string;
  /** The feature the file belongs to: its name without `.form.ts` / `.table.ts`. */
  feature: string;
  kind: "form" | "table";
  schema: FormDef | TableDef;
  /** Set when the schema is made by `fromTemplate`. */
  record?: TemplateRecord;
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const templatesDir = (loaded: LoadedConfig) => path.join(loaded.root, "templates");
const TEMPLATES_DOC = "docs/templates.md in the ftg package";

/** Every template file of the project (`<root>/templates/*.template.ts`). */
export async function loadTemplates(loaded: LoadedConfig): Promise<{ templates: FoundTemplate[]; problems: Problem[] }> {
  const templates: FoundTemplate[] = [];
  const problems: Problem[] = [];
  for (const file of findFiles(templatesDir(loaded), [".template.ts"]).sort()) {
    const rel = relativePosix(loaded.projectRoot, file);
    let exported: Record<string, unknown>;
    try {
      exported = await importProjectModule(file, loaded.projectRoot);
    } catch (error) {
      problems.push({ code: "TEMPLATE_UNLOADABLE", file: rel, message: `Could not load the template file: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`, fix: "A template is plain data. Fix the syntax or import error." });
      continue;
    }
    for (const [exportName, value] of Object.entries(exported)) {
      if (isObject(value) && "versions" in value && "kind" in value) templates.push({ file, rel, exportName, template: value as unknown as TemplateDef });
    }
  }
  return { templates, problems };
}

/** Every form and table of the project, with the template behind it when it has one. */
export async function loadSchemas(loaded: LoadedConfig): Promise<FoundSchema[]> {
  const files = [...new Set(loaded.layout.scanRoots.flatMap((root) => findFiles(root, [".form.ts", ".table.ts"])))].sort();
  const found: FoundSchema[] = [];
  for (const file of files) {
    const kind = file.endsWith(".form.ts") ? "form" : "table";
    let exported: Record<string, unknown>;
    try {
      exported = await importProjectModule(file, loaded.projectRoot);
    } catch {
      continue; // ftg validate reports files that do not load
    }
    for (const [exportName, value] of Object.entries(exported)) {
      if (!isObject(value) || !(kind === "form" ? "sections" in value : "columns" in value && "query" in value)) continue;
      found.push({ file, rel: relativePosix(loaded.projectRoot, file), exportName, feature: path.basename(file).replace(/\.(form|table)\.ts$/, ""), kind, schema: value as unknown as FormDef | TableDef, record: templateRecord(value) });
      break;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// What changes on a screen, in words
// ---------------------------------------------------------------------------------------------

const show = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
const text = (message: { default?: string } | undefined) => message?.default;

/** A schema as a flat list of things a person would notice, in a stable order. */
function facts(schema: FormDef | TableDef): Map<string, string> {
  const out = new Map<string, string>();
  const put = (key: string, value: unknown) => {
    if (value !== undefined) out.set(key, show(value));
  };
  if ("sections" in schema) {
    put("layout", `${schema.layout.type}, ${String(schema.layout.columns)} column${schema.layout.columns === 1 ? "" : "s"}`);
    put("sections", schema.sections.map((section) => section.id).join(", "));
    for (const section of schema.sections) {
      put(`section "${section.id}" title`, text(section.title));
      put(`section "${section.id}" fields`, section.fields.map((field) => field.name).join(", "));
      for (const field of section.fields) {
        put(`field "${field.name}" widget`, field.widget);
        put(`field "${field.name}" label`, text(field.label));
        put(`field "${field.name}" span`, field.span);
        put(`field "${field.name}" help`, text(field.help));
        put(`field "${field.name}" placeholder`, text(field.placeholder));
        put(`field "${field.name}" options`, field.options);
        put(`field "${field.name}" data source`, field.dataSource);
      }
    }
    (schema.rules ?? []).forEach((rule) => put(`rule ${JSON.stringify(rule)}`, "on"));
    return out;
  }
  put("columns", schema.columns.filter((column) => !column.hidden).map((column) => column.name).join(", "));
  put("hidden columns", schema.columns.filter((column) => column.hidden).map((column) => column.name).join(", ") || undefined);
  for (const column of schema.columns) {
    for (const key of ["cell", "width", "align", "pinned", "aggregate", "groupable", "options"] as const) put(`column "${column.name}" ${key}`, column[key]);
    put(`column "${column.name}" header`, text(column.header));
  }
  put("features", schema.features.map((feature) => feature.name).join(", "));
  for (const feature of schema.features) put(`feature "${feature.name}" options`, feature.options);
  put("row actions", schema.rowActions.map((action) => action.id).join(", "));
  for (const action of schema.rowActions) {
    for (const key of ["kind", "to", "bulk", "destructive", "confirm"] as const) put(`action "${action.id}" ${key}`, action[key]);
  }
  put("page sizes", schema.pageSizes.join(", "));
  put("page size", schema.pageSize);
  put("density", schema.density);
  put("default sort", schema.defaultSort);
  return out;
}

/** What differs between two versions of the same screen: `~` changed, `+` new, `-` gone. Empty when they draw the same. */
export function schemaChanges(before: FormDef | TableDef, after: FormDef | TableDef): string[] {
  const a = facts(before);
  const b = facts(after);
  const changes: string[] = [];
  for (const [key, value] of a) {
    const next = b.get(key);
    if (next === undefined) changes.push(`- ${key}${value === "on" ? "" : `: ${value}`}`);
    else if (next !== value) changes.push(`~ ${key}: ${value} → ${next}`);
  }
  for (const [key, value] of b) if (!a.has(key)) changes.push(`+ ${key}${value === "on" ? "" : `: ${value}`}`);
  return changes;
}

// ---------------------------------------------------------------------------------------------
// Reading and writing a form or table file
// ---------------------------------------------------------------------------------------------

const IDENT = "[A-Za-z_$][\\w$]*";

/** Where the call that starts at `open` (its opening bracket) ends, skipping strings and comments. */
function closeOf(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i] as string;
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i += 1; i < source.length && source[i] !== ch; i += 1) if (source[i] === "\\") i += 1;
    } else if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (ch === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2) + 1;
      if (i === 0) return -1;
    } else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

type Parsed = {
  crlf: boolean;
  /** Everything before the schema: imports and comments. */
  head: string;
  /** Everything after it. */
  tail: string;
  exportName: string;
  call: string;
  /** The template a usage names, as imported. */
  templateExport?: string;
  ids: { model: string; endpoint: string; edit?: string };
};

function parseSchemaFile(source: string, found: FoundSchema): Parsed {
  const crlf = source.includes("\r\n");
  const text = source.replace(/\r\n/g, "\n");
  const unreadable = (what: string) =>
    new CliError({
      code: "TEMPLATE_FILE_UNREADABLE",
      file: found.rel,
      message: `Could not rewrite ${found.rel}: ${what}.`,
      fix: `Keep the file in the shape ftg generates (one \`export const … = ${found.kind === "form" ? "defineForm" : "defineTable"}({ … })\` whose model and endpoint are imported names), or write the usage by hand: see ${TEMPLATES_DOC}.`,
    });
  const start = new RegExp(`^export const (${IDENT}) = (defineForm|defineTable|fromTemplate)\\(`, "m").exec(text);
  if (!start) throw unreadable("no `export const … = defineForm(`, `defineTable(` or `fromTemplate(` was found");
  const open = start.index + start[0].length - 1;
  const close = closeOf(text, open);
  if (close === -1) throw unreadable("the end of the schema was not found");
  const body = text.slice(open, close + 1);
  const pick = (pattern: string) => new RegExp(pattern).exec(body)?.[1];
  const model = pick(`\\bmodel:\\s*(${IDENT})\\s*[,}]`);
  const endpoint = pick(`\\b${found.kind === "form" ? "operation" : "query"}:\\s*(${IDENT})\\s*[,}]`);
  if (!model) throw unreadable("`model:` is not an imported name");
  if (!endpoint) throw unreadable(`\`${found.kind === "form" ? "operation" : "query"}:\` is not an imported name`);
  const edit = pick(`\\bedit:\\s*\\{\\s*operation:\\s*(${IDENT})`);
  if (found.kind === "table" && (found.schema as TableDef).edit && !edit) throw unreadable("`edit.operation` is not an imported name");
  return {
    crlf,
    head: text.slice(0, start.index),
    tail: text.slice(close + 1).replace(/^;/, ""),
    exportName: start[1] as string,
    call: start[2] as string,
    templateExport: start[2] === "fromTemplate" ? pick(`^\\(\\s*(${IDENT})\\s*,`) : undefined,
    ids: { model, endpoint, edit },
  };
}

/** Changes which helpers the file imports from ftg. */
function swapHelper(head: string, remove: string[], add: string): string {
  const pattern = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${PACKAGE_NAME}["'];?`);
  const match = pattern.exec(head);
  if (!match) return `import { ${add} } from "${PACKAGE_NAME}";\n${head}`;
  const names = (match[1] as string).split(",").map((name) => name.trim()).filter((name) => name && !remove.includes(name) && name !== add);
  return head.replace(pattern, `import { ${[add, ...names].join(", ")} } from "${PACKAGE_NAME}";`);
}

const dropImport = (head: string, name: string) => head.replace(new RegExp(`^import\\s*\\{\\s*${name}\\s*\\}\\s*from\\s*["'][^"']+["'];?\\n`, "m"), "");

function addImport(head: string, line: string): string {
  if (head.includes(line)) return head;
  const pattern = /^import[\s\S]*?from\s*["'][^"']+["'];?[ \t]*$/gm;
  let end = -1;
  for (let match = pattern.exec(head); match; match = pattern.exec(head)) end = match.index + match[0].length;
  return end === -1 ? `${line}\n${head}` : `${head.slice(0, end)}\n${line}${head.slice(end)}`;
}

/** Replaces the comment ftg wrote above the schema; a comment a person wrote stays. */
function setComment(head: string, comment: string): string {
  const pattern = /\/\*\*\n \* (?:View and Behavior of|The "[^"\n]*" (?:form|table), arranged by)[\s\S]*?\*\/\n$/;
  return pattern.test(head) ? head.replace(pattern, comment) : head;
}

function printUse(kind: "form" | "table", use: FormUse | TableUse, ids: Parsed["ids"]): string {
  const params = use.params && Object.keys(use.params).length > 0 ? { params: use.params } : {};
  const overrides = use.overrides && Object.keys(use.overrides).length > 0 ? { overrides: use.overrides } : {};
  if (kind === "form") {
    const form = use as FormUse;
    return printTs({ version: form.version, id: form.id, model: raw(ids.model), operation: raw(ids.endpoint), ...params, fields: form.fields, submit: form.submit, ...overrides });
  }
  const table = use as TableUse;
  return printTs({
    version: table.version,
    id: table.id,
    model: raw(ids.model),
    query: raw(ids.endpoint),
    ...params,
    columns: table.columns,
    filters: table.filters,
    empty: table.empty,
    ...(table.edit ? { edit: { operation: raw(ids.edit as string), fields: table.edit.fields } } : {}),
    ...overrides,
  });
}

/** The file of a screen rewritten as a usage of a template. Imports and anything else in the file stay. */
function usageFile(loaded: LoadedConfig, found: FoundSchema, target: FoundTemplate, use: FormUse | TableUse): string {
  const parsed = parseSchemaFile(readFileSync(found.file, "utf8"), found);
  let head = swapHelper(parsed.head, [found.kind === "form" ? "defineForm" : "defineTable"], "fromTemplate");
  if (parsed.templateExport && parsed.templateExport !== target.exportName) head = dropImport(head, parsed.templateExport);
  head = addImport(head, `import { ${target.exportName} } from "${importSpecifier(loaded.projectRoot, found.file, target.file.replace(/\.ts$/, ""), true)}";`);
  const first = ` * The "${use.id}" ${found.kind}, arranged by the "${target.template.name}" template (version ${String(use.version)}).`;
  head = setComment(
    head,
    found.kind === "form"
      ? `/**\n${first}\n * This file holds what belongs to this form: its fields with their labels and choices. Layout,\n * sections and rules come from the template; \`overrides\` changes them here only.\n * \`ftg template detach\` makes it a form of its own again.\n */\n`
      : `/**\n${first}\n * This file holds what belongs to this table: its columns, filters and empty text. Column order,\n * tools, row actions and page size come from the template; \`overrides\` changes them here only.\n * \`ftg template detach\` makes it a table of its own again.\n */\n`,
  );
  const out = `${head}export const ${parsed.exportName} = fromTemplate(${target.exportName}, ${printUse(found.kind, use, parsed.ids)});${parsed.tail}`;
  return parsed.crlf ? out.replace(/\n/g, "\r\n") : out;
}

/** The file of a usage rewritten as a schema of its own, drawing exactly what it drew. */
function detachedFile(found: FoundSchema): string {
  const parsed = parseSchemaFile(readFileSync(found.file, "utf8"), found);
  const helper = found.kind === "form" ? "defineForm" : "defineTable";
  let head = swapHelper(parsed.head, ["fromTemplate"], helper);
  if (parsed.templateExport) head = dropImport(head, parsed.templateExport);
  head = setComment(head, `/**\n * View and Behavior of the "${found.schema.id}" ${found.kind}. It was arranged by a template once and is yours to edit now.\n */\n`);
  const { template: _template, ...own } = found.schema as (FormDef | TableDef) & { template?: unknown };
  void _template;
  const plain: Record<string, unknown> = { ...own, model: raw(parsed.ids.model) };
  if (found.kind === "form") plain.operation = raw(parsed.ids.endpoint);
  else {
    plain.query = raw(parsed.ids.endpoint);
    const edit = (found.schema as TableDef).edit;
    if (edit) plain.edit = { operation: raw(parsed.ids.edit as string), fields: edit.fields };
  }
  const out = `${head}export const ${parsed.exportName} = ${helper}(${printTs(plain)});${parsed.tail}`;
  return parsed.crlf ? out.replace(/\n/g, "\r\n") : out;
}

/** What a screen brings to a template: its own half, taken from the schema it is today. */
function useOf(found: FoundSchema, version: number, params: Record<string, ParamValue>, keepOverrides: boolean): FormUse | TableUse {
  const overrides = keepOverrides && found.record?.use.overrides ? { overrides: found.record.use.overrides } : {};
  if (found.kind === "form") {
    const form = found.schema as FormDef;
    const fields = (found.record?.use as FormUse | undefined)?.fields ?? form.sections.flatMap((section) => section.fields);
    return { version, id: form.id, model: form.model, operation: form.operation, params, fields, submit: form.submit, ...overrides } as FormUse;
  }
  const table = found.schema as TableDef;
  const before = found.record?.use as TableUse | undefined;
  return { version, id: table.id, model: table.model, query: table.query, params, columns: before?.columns ?? table.columns, filters: table.filters, empty: table.empty, ...(table.edit ? { edit: table.edit } : {}), ...overrides } as TableUse;
}

type Named = { name: string; type?: FieldType; format?: string; /** Drawn by default: not a hidden field or a hidden column. */ shown?: boolean };

/** The fields a parameter can name on this screen, with the type the template checks. */
function namedFields(found: FoundSchema): Named[] {
  if (found.kind === "form") {
    const form = found.schema as FormDef;
    const fields = (found.record?.use as FormUse | undefined)?.fields ?? form.sections.flatMap((section) => section.fields);
    return fields.map((field) => ({ name: field.name, type: form.operation.write?.fields?.[field.name]?.type, format: form.operation.write?.fields?.[field.name]?.format, shown: field.widget !== "hidden" }));
  }
  const table = found.schema as TableDef;
  const columns = (found.record?.use as TableUse | undefined)?.columns ?? table.columns;
  return columns.map((column) => {
    const field = table.model.fields?.[(column.path ?? column.name).split(".")[0] as string] ?? table.model.fields?.[column.name];
    return { name: column.name, type: field?.type, format: field?.format, shown: !column.hidden };
  });
}

async function writeFiles(files: PlannedFile[], dryRun: boolean | undefined): Promise<{ path: string; action: string }[]> {
  const items = await plan(files);
  if (!dryRun) await commit(items);
  return items.map((item) => ({ path: item.rel, action: item.action }));
}

async function open(cwd: string) {
  const projectRoot = findProjectRoot(cwd);
  const loaded = await loadConfig(projectRoot);
  const { templates, problems } = await loadTemplates(loaded);
  const schemas = await loadSchemas(loaded);
  return { projectRoot, loaded, templates, problems, schemas };
}

function findTemplate(templates: FoundTemplate[], name: string): FoundTemplate {
  const found = templates.find((entry) => entry.template.name === name);
  if (!found) {
    throw new CliError({
      code: "TEMPLATE_UNKNOWN",
      message: `There is no template named "${name}".`,
      fix: templates.length > 0 ? `Use one of: ${templates.map((entry) => entry.template.name).join(", ")}.` : "The project has no templates yet. Make one with `ftg template extract <feature> <feature> --name <name>`.",
    });
  }
  return found;
}

function findFeatures(schemas: FoundSchema[], names: string[], kind?: "form" | "table"): FoundSchema[] {
  return names.map((name) => {
    const matches = schemas.filter((schema) => schema.feature === name && (!kind || schema.kind === kind));
    if (matches.length === 0) {
      const all = schemas.filter((schema) => !kind || schema.kind === kind).map((schema) => schema.feature);
      throw new CliError({ code: "FEATURE_UNKNOWN", message: `No ${kind ?? "form or table"} was found for the feature "${name}".`, fix: all.length > 0 ? `Use one of: ${all.join(", ")}.` : `Generate one first with \`ftg generate ${kind ?? "form"}\`.` });
    }
    return matches[0] as FoundSchema;
  });
}

const asProblems = (found: FoundSchema, record: TemplateRecord | undefined, severity: "error" | "warning"): Problem[] =>
  (record?.problems ?? []).filter((problem) => problem.severity === severity).map(({ severity: _severity, ...problem }) => ({ ...problem, file: found.rel, feature: found.feature }));

// ---------------------------------------------------------------------------------------------
// ftg template list
// ---------------------------------------------------------------------------------------------

export async function runTemplateList(options: { cwd: string }): Promise<CommandResult> {
  const { templates, problems, schemas } = await open(options.cwd);
  const usages = schemas.filter((schema) => schema.record);
  return {
    ok: problems.length === 0,
    command: "template list",
    templates: templates.map((entry) => {
      const mine = usages.filter((usage) => usage.record?.template.name === entry.template.name);
      const latest = latestVersion(entry.template);
      const versions = templateVersions(entry.template);
      return {
        name: entry.template.name,
        kind: entry.template.kind,
        file: entry.rel,
        export: entry.exportName,
        description: entry.template.description,
        versions,
        latest,
        params: entry.template.versions[latest]?.params ?? {},
        changes: Object.fromEntries(versions.filter((version) => entry.template.versions[version]?.changes).map((version) => [version, entry.template.versions[version]?.changes])),
        usages: mine.map((usage) => ({
          feature: usage.feature,
          file: usage.rel,
          version: usage.record?.use.version,
          outdated: (usage.record?.use.version ?? 0) < latest,
          params: usage.record?.use.params ?? {},
          overrides: Object.keys(usage.record?.use.overrides ?? {}),
          leftOut: usage.record?.leftOut ?? [],
        })),
        unusedVersions: versions.filter((version) => version !== latest && !mine.some((usage) => usage.record?.use.version === version)),
      };
    }),
    /** Screens that are not arranged by a template. */
    plain: { forms: schemas.filter((schema) => !schema.record && schema.kind === "form").map((schema) => schema.feature), tables: schemas.filter((schema) => !schema.record && schema.kind === "table").map((schema) => schema.feature) },
    errors: problems,
  };
}

// ---------------------------------------------------------------------------------------------
// ftg template apply
// ---------------------------------------------------------------------------------------------

export type ParamQuestion = { feature: string; param: string; def: TemplateParam; candidates: string[] };

export type TemplateApplyOptions = {
  cwd: string;
  name: string;
  features: string[];
  /** `name=value`, or `feature:name=value` for one feature only. A list of fields is `a,b`. */
  params?: string[];
  version?: number;
  dryRun?: boolean;
  /** Asks a person for a parameter the command line did not give. Without it, a missing one is an error. */
  ask?: (question: ParamQuestion) => Promise<ParamValue | undefined>;
};

function readParamFlags(flags: string[] | undefined, feature: string, defs: Record<string, TemplateParam>, template: string): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const flag of flags ?? []) {
    const at = flag.indexOf("=");
    if (at <= 0) throw new CliError({ code: "PARAM_INVALID", message: `--param "${flag}" is not name=value.`, fix: "Write it as --param title=name, or --param create-post:title=name for one feature." });
    let name = flag.slice(0, at);
    const value = flag.slice(at + 1);
    if (name.includes(":")) {
      const [only, rest] = [name.slice(0, name.indexOf(":")), name.slice(name.indexOf(":") + 1)];
      if (only !== feature) continue;
      name = rest;
    }
    const def = defs[name];
    if (!def) throw new CliError({ code: "TEMPLATE_PARAM_UNKNOWN", param: name, message: `"${name}" is not a parameter of the "${template}" template.`, fix: Object.keys(defs).length > 0 ? `Use one of: ${Object.keys(defs).join(", ")}.` : "This template takes no parameters." });
    if (def.kind === "fields") out[name] = value.split(",").map((entry) => entry.trim()).filter(Boolean);
    else if (def.kind === "value" && def.type === "number") out[name] = Number(value);
    else if (def.kind === "value" && def.type === "boolean") out[name] = value === "true" || value === "yes" || value === "1";
    else out[name] = value;
  }
  return out;
}

/** The parameters of one screen: what the command line gives, then fields that carry the parameter's own name, then what a person answers. */
async function paramsFor(found: FoundSchema, target: FoundTemplate, version: number, options: Pick<TemplateApplyOptions, "params" | "ask">, start: Record<string, ParamValue>): Promise<{ params: Record<string, ParamValue>; byName: string[] }> {
  const defs = target.template.versions[version]?.params ?? {};
  const params: Record<string, ParamValue> = { ...Object.fromEntries(Object.entries(start).filter(([name]) => defs[name])), ...readParamFlags(options.params, found.feature, defs, target.template.name) };
  const fields = namedFields(found);
  const byName: string[] = [];
  for (const [name, def] of Object.entries(defs)) {
    if (params[name] !== undefined || def.kind === "value") {
      if (params[name] === undefined && def.kind === "value" && def.default === undefined && !def.optional && options.ask) {
        const answer = await options.ask({ feature: found.feature, param: name, def, candidates: (def.choices ?? []).map(String) });
        if (answer !== undefined) params[name] = answer;
      }
      continue;
    }
    const candidates = candidatesFor(def, fields);
    if (def.kind === "field" && candidates.includes(name)) {
      params[name] = name;
      byName.push(name);
    } else if (!def.optional && options.ask) {
      const answer = await options.ask({ feature: found.feature, param: name, def, candidates });
      if (answer !== undefined) params[name] = answer;
    }
  }
  return { params, byName };
}

export async function runTemplateApply(options: TemplateApplyOptions): Promise<CommandResult> {
  const { loaded, templates, schemas } = await open(options.cwd);
  const target = findTemplate(templates, options.name);
  const broken = checkTemplate(target.template).filter((problem) => problem.severity === "error");
  if (broken.length > 0) return { ok: false, command: "template apply", errors: broken.map(({ severity: _severity, ...problem }) => ({ ...problem, file: target.rel })), files: [] };
  const version = options.version ?? latestVersion(target.template);
  if (!target.template.versions[version]) throw new CliError({ code: "TEMPLATE_VERSION_UNKNOWN", message: `The "${options.name}" template has no version ${String(version)}.`, fix: `Use one of: ${templateVersions(target.template).join(", ")}.` });
  if (options.features.length === 0) throw new CliError({ code: "MISSING_FLAG", flag: "feature", message: "Missing --feature: which screens the template is put on.", fix: `Pass --feature with one or more ${target.template.kind} features, comma-separated.` });

  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const files: PlannedFile[] = [];
  const screens: Record<string, unknown>[] = [];
  for (const found of findFeatures(schemas, options.features, target.template.kind)) {
    const sameTemplate = found.record?.template.name === target.template.name;
    const { params, byName } = await paramsFor(found, target, version, options, sameTemplate ? (found.record?.use.params ?? {}) : {});
    const use = useOf(found, version, params, sameTemplate);
    const after = fromTemplate(target.template as FormTemplateDef & TableTemplateDef, use as FormUse & TableUse);
    const record = templateRecord(after);
    const failed = asProblems(found, record, "error").map((problem) =>
      problem.code === "TEMPLATE_PARAM_MISSING" ? { ...problem, fix: `${String(problem.fix)} On the command line: --param ${found.feature}:${String(problem.param)}=<${target.template.versions[version]?.params?.[String(problem.param)]?.kind === "value" ? "value" : "field"}>.` } : problem,
    );
    errors.push(...failed);
    warnings.push(...asProblems(found, record, "warning"));
    if (found.record && !sameTemplate && Object.keys(found.record.use.overrides ?? {}).length > 0) {
      warnings.push({ code: "TEMPLATE_OVERRIDES_DROPPED", file: found.rel, feature: found.feature, message: `"${found.feature}" was arranged by "${found.record.template.name}" with overrides of its own; they were written for that template and are not carried over.`, fix: "Add the ones that still apply under `overrides` in the file." });
    }
    screens.push({ feature: found.feature, file: found.rel, version, params, matchedByName: byName, changes: schemaChanges(found.schema, after), leftOut: record?.leftOut ?? [] });
    if (failed.length === 0) files.push({ path: found.file, rel: found.rel, content: usageFile(loaded, found, target, use), kind: "generated" });
  }
  // One screen that does not fit stops the whole command: nothing is half-applied.
  const written = errors.length === 0 ? await writeFiles(files, options.dryRun) : [];
  return { ok: errors.length === 0, command: "template apply", dryRun: Boolean(options.dryRun), template: target.template.name, version, screens, files: written, errors, warnings };
}

// ---------------------------------------------------------------------------------------------
// ftg template upgrade
// ---------------------------------------------------------------------------------------------

export type TemplateUpgradeOptions = { cwd: string; name: string; features?: string[]; to?: number; params?: string[]; dryRun?: boolean; ask?: TemplateApplyOptions["ask"] };

export async function runTemplateUpgrade(options: TemplateUpgradeOptions): Promise<CommandResult> {
  const { loaded, templates, schemas } = await open(options.cwd);
  const target = findTemplate(templates, options.name);
  const to = options.to ?? latestVersion(target.template);
  if (!target.template.versions[to]) throw new CliError({ code: "TEMPLATE_VERSION_UNKNOWN", message: `The "${options.name}" template has no version ${String(to)}.`, fix: `Use one of: ${templateVersions(target.template).join(", ")}.` });
  const all = schemas.filter((schema) => schema.record?.template.name === target.template.name);
  const chosen = options.features && options.features.length > 0 ? findFeatures(all, options.features) : all;

  const errors: Problem[] = [];
  const files: PlannedFile[] = [];
  const usages: Record<string, unknown>[] = [];
  for (const found of chosen) {
    const from = found.record?.use.version ?? 0;
    if (from === to) {
      usages.push({ feature: found.feature, file: found.rel, from, to, status: "current", changes: [] });
      continue;
    }
    const { params } = await paramsFor(found, target, to, options, found.record?.use.params ?? {});
    const use = useOf(found, to, params, true);
    const after = fromTemplate(target.template as FormTemplateDef & TableTemplateDef, use as FormUse & TableUse);
    const record = templateRecord(after);
    const failed = asProblems(found, record, "error").map((problem) => (problem.code === "TEMPLATE_PARAM_MISSING" ? { ...problem, fix: `${String(problem.fix)} On the command line: --param ${found.feature}:${String(problem.param)}=<value>.` } : problem));
    errors.push(...failed);
    usages.push({ feature: found.feature, file: found.rel, from, to, status: failed.length > 0 ? "blocked" : "upgraded", changes: schemaChanges(found.schema, after), leftOut: record?.leftOut ?? [], ...(failed.length > 0 ? { problems: failed } : {}) });
    if (failed.length === 0) files.push({ path: found.file, rel: found.rel, content: usageFile(loaded, found, target, use), kind: "generated" });
  }
  // Each screen stands alone: the ones that fit move, the ones that do not stay on their version.
  const written = await writeFiles(files, options.dryRun);
  const still = new Set(all.map((found) => (usages.find((usage) => usage.feature === found.feature && usage.status === "upgraded") ? to : (found.record?.use.version ?? 0))));
  return {
    ok: errors.length === 0,
    command: "template upgrade",
    dryRun: Boolean(options.dryRun),
    template: target.template.name,
    to,
    changes: target.template.versions[to]?.changes,
    usages,
    files: written,
    /** Versions no screen is on any more: their blocks can be deleted from the template file. */
    unusedVersions: templateVersions(target.template).filter((version) => version !== latestVersion(target.template) && !still.has(version)),
    errors,
  };
}

// ---------------------------------------------------------------------------------------------
// ftg template detach
// ---------------------------------------------------------------------------------------------

export async function runTemplateDetach(options: { cwd: string; features: string[]; dryRun?: boolean }): Promise<CommandResult> {
  const { schemas } = await open(options.cwd);
  if (options.features.length === 0) throw new CliError({ code: "MISSING_FLAG", flag: "feature", message: "Missing --feature: which screens leave their template.", fix: "Pass --feature with one or more features, comma-separated." });
  const files: PlannedFile[] = [];
  const screens: Record<string, unknown>[] = [];
  for (const name of options.features) {
    const matches = schemas.filter((schema) => schema.feature === name);
    if (matches.length === 0) findFeatures(schemas, [name]);
    for (const found of matches) {
      if (!found.record) {
        screens.push({ feature: found.feature, file: found.rel, status: "plain" });
        continue;
      }
      screens.push({ feature: found.feature, file: found.rel, status: "detached", template: found.record.template.name, version: found.record.use.version });
      files.push({ path: found.file, rel: found.rel, content: detachedFile(found), kind: "generated" });
    }
  }
  return { ok: true, command: "template detach", dryRun: Boolean(options.dryRun), screens, files: await writeFiles(files, options.dryRun) };
}

// ---------------------------------------------------------------------------------------------
// ftg template extract
// ---------------------------------------------------------------------------------------------

export type TemplateExtractOptions = {
  cwd: string;
  features: string[];
  name?: string;
  /** Fields that become parameters. Left out: the fields every screen has under the same name and type. */
  params?: string[];
  description?: string;
  dryRun?: boolean;
};

const ruleFields = (condition: Condition | undefined, out: string[] = []): string[] => {
  if (!condition) return out;
  if ("and" in condition) condition.and.forEach((inner) => ruleFields(inner, out));
  else if ("or" in condition) condition.or.forEach((inner) => ruleFields(inner, out));
  else out.push(condition.field);
  return out;
};

/** A rule with its field names replaced by the parameters that stand for them. */
function templatedRule(rule: Rule): unknown {
  const condition = (value: Condition | undefined): unknown => {
    if (!value) return undefined;
    if ("and" in value) return { and: value.and.map(condition) };
    if ("or" in value) return { or: value.or.map(condition) };
    return { ...value, field: { param: value.field } };
  };
  return {
    field: { param: rule.field },
    ...(rule.visibleWhen ? { visibleWhen: condition(rule.visibleWhen) } : {}),
    ...(rule.disabledWhen ? { disabledWhen: condition(rule.disabledWhen) } : {}),
    ...(rule.requiredWhen ? { requiredWhen: condition(rule.requiredWhen) } : {}),
  };
}

type Extracted = { template: TemplateDef; usages: { feature: string; params: Record<string, ParamValue> }[]; notes: string[] };

function chooseParams(named: Named[][], features: string[], wanted: string[] | undefined, notes: string[]): Record<string, TemplateParam> {
  const first = named[0] as Named[];
  // A field every screen shows. One that is hidden everywhere (an id, a version) is not part of how the screens look.
  const inAll = (name: string) => named.every((fields) => fields.some((field) => field.name === name && field.shown !== false));
  const typesOf = (name: string) => [...new Set(named.map((fields) => fields.find((field) => field.name === name)?.type).filter((type): type is FieldType => type !== undefined))];
  const params: Record<string, TemplateParam> = {};
  if (wanted) {
    for (const name of wanted) {
      const where = features.filter((_, index) => (named[index] as Named[]).some((field) => field.name === name));
      if (where.length === 0) throw new CliError({ code: "FIELD_UNKNOWN", message: `--params names "${name}", which none of these screens has.`, fix: `Use fields of ${features[0] as string}: ${first.map((field) => field.name).join(", ")}.` });
      const types = typesOf(name);
      params[name] = { kind: "field", ...(types.length === 1 ? { type: types[0] } : {}), ...(where.length < features.length ? { optional: true } : {}) };
      if (where.length < features.length) notes.push(`"${name}" is a parameter only ${where.join(", ")} can fill, so it is optional.`);
    }
    return params;
  }
  if (named.length < 2) return params;
  for (const field of first) {
    const types = typesOf(field.name);
    if (inAll(field.name) && types.length <= 1) params[field.name] = { kind: "field", ...(types.length === 1 ? { type: types[0] } : {}) };
  }
  return params;
}

function extractForm(name: string, description: string | undefined, schemas: FoundSchema[], wanted: string[] | undefined): Extracted {
  const notes: string[] = [];
  const forms = schemas.map((schema) => schema.schema as FormDef);
  const features = schemas.map((schema) => schema.feature);
  const first = forms[0] as FormDef;
  const params = chooseParams(schemas.map(namedFields), features, wanted, notes);
  const viewOf = (form: FormDef, field: string) => form.sections.flatMap((section) => section.fields).find((view) => view.name === field);

  forms.forEach((form, index) => {
    if (index > 0 && (form.layout.type !== first.layout.type || form.layout.columns !== first.layout.columns)) notes.push(`${features[index] as string} is laid out as ${form.layout.type} with ${String(form.layout.columns)} column(s); the template takes ${first.layout.type} with ${String(first.layout.columns)} from ${features[0] as string}.`);
  });

  let open = false;
  const sections: FormTemplateDef["versions"][number]["form"]["sections"] = [];
  for (const section of first.sections) {
    const slots: FieldSlot[] = [];
    const own: string[] = [];
    for (const field of section.fields) {
      if (params[field.name]) {
        const spans = forms.map((form) => viewOf(form, field.name)?.span);
        slots.push({ param: field.name, ...(spans[0] !== undefined && spans.every((span) => span === spans[0]) ? { span: spans[0] } : {}) });
      } else if (!open) {
        open = true;
        slots.push({ rest: true });
      } else if (!slots.some((slot) => "rest" in slot)) own.push(field.name);
    }
    if (own.length > 0) notes.push(`Section "${section.id}" of ${features[0] as string} has fields of its own (${own.join(", ")}). In the template they go to the first place that takes the rest; give "${section.id}" a place with \`only\`, or name them with --params.`);
    if (slots.length > 0) sections.push({ id: section.id, ...(section.title ? { title: section.title } : {}), ...(section.description ? { description: section.description } : {}), fields: slots });
    else notes.push(`Section "${section.id}" of ${features[0] as string} has nothing the screens share, so the template has no such section.`);
  }
  if (sections.length === 0) sections.push({ id: "main", fields: [] });
  if (!open) (sections[sections.length - 1] as { fields: FieldSlot[] }).fields.push({ rest: true });

  const rules: unknown[] = [];
  for (const rule of first.rules ?? []) {
    const fields = [rule.field, ...ruleFields(rule.visibleWhen), ...ruleFields(rule.disabledWhen), ...ruleFields(rule.requiredWhen)];
    if (fields.every((field) => params[field]) && forms.every((form) => (form.rules ?? []).some((other) => same(other, rule)))) rules.push(templatedRule(rule));
    else notes.push(`The rule on "${rule.field}" is not shared by every screen (or uses a field that is not a parameter), so it is not in the template. Keep it per form under overrides.rules.`);
  }

  const template = {
    format: SCHEMA_FORMAT,
    kind: "form",
    name,
    ...(description ? { description } : {}),
    versions: { 1: { ...(Object.keys(params).length > 0 ? { params } : {}), form: { layout: { type: first.layout.type, columns: first.layout.columns }, sections, ...(rules.length > 0 ? { rules } : {}) } } },
  } as FormTemplateDef;
  return { template, notes, usages: schemas.map((schema) => ({ feature: schema.feature, params: Object.fromEntries(namedFields(schema).filter((field) => params[field.name]).map((field) => [field.name, field.name])) })) };
}

function extractTable(name: string, description: string | undefined, schemas: FoundSchema[], wanted: string[] | undefined): Extracted {
  const notes: string[] = [];
  const tables = schemas.map((schema) => schema.schema as TableDef);
  const features = schemas.map((schema) => schema.feature);
  const first = tables[0] as TableDef;
  const params: Record<string, TemplateParam> = chooseParams(schemas.map(namedFields), features, wanted, notes);
  const values: Record<string, ParamValue>[] = schemas.map((schema) => Object.fromEntries(namedFields(schema).filter((field) => params[field.name]).map((field) => [field.name, field.name])));

  let open = false;
  const columns: ColumnSlot[] = [];
  for (const column of first.columns) {
    if (!params[column.name]) {
      if (!open) columns.push({ rest: true });
      open = true;
      continue;
    }
    const others = tables.map((table) => table.columns.find((entry) => entry.name === column.name));
    const agreed: Record<string, unknown> = {};
    for (const key of ["cell", "width", "align", "pinned", "hidden", "aggregate", "groupable"] as (keyof ColumnView)[]) {
      if (column[key] !== undefined && others.every((other) => other && same(other[key], column[key]))) agreed[key] = column[key];
    }
    columns.push({ param: column.name, ...agreed } as ColumnSlot);
  }
  if (!open) columns.push({ rest: true });

  /** A value every table has: kept as it is when they agree, a value parameter when only a text, number or switch differs. */
  const shared = (label: string, paramName: string, picked: unknown[], at: number[] = tables.map((_, index) => index)): unknown => {
    if (picked.every((value) => same(value, picked[0]))) return picked[0];
    const kinds = new Set(picked.map((value) => typeof value));
    const kind = [...kinds][0];
    if (kinds.size === 1 && (kind === "string" || kind === "number" || kind === "boolean")) {
      // A screen that does not have the thing at all gives no value for it.
      params[paramName] = { kind: "value", type: kind, ...(at.length < tables.length ? { optional: true } : {}) };
      picked.forEach((value, index) => ((values[at[index] as number] as Record<string, ParamValue>)[paramName] = value as ParamValue));
      return { param: paramName };
    }
    notes.push(`${label} differs between the screens in a way a parameter cannot say; the template takes it from ${features[0] as string}.`);
    return picked[0];
  };

  const tools: unknown[] = [];
  for (const feature of first.features) {
    const others = tables.map((table) => table.features.find((entry) => entry.name === feature.name));
    const has = tables.map((_, index) => index).filter((index) => others[index]);
    // A screen may lack a tool only because its API cannot do it. Then the tool is still shared: the template offers it and that screen does not take it.
    const cannot = (index: number) => {
      const table = tables[index] as TableDef;
      const available = tableFeatureMetaByName[feature.name]?.available?.(table.query, { model: table.model }) ?? true;
      return available !== true || ((feature.name === "row-edit" || feature.name === "batch-edit") && !table.edit);
    };
    const lacking = tables.map((_, index) => index).filter((index) => !others[index]);
    if (lacking.some((index) => !cannot(index))) {
      notes.push(`"${feature.name}" is on ${has.map((index) => features[index]).join(", ")} only, so it is not in the template. Add it per table under overrides.features.`);
      continue;
    }
    if (lacking.length > 0) notes.push(`"${feature.name}" is in the template; ${lacking.map((index) => features[index]).join(", ")} will not get it, because the API there cannot do it.`);
    const present = has.map((index) => others[index] as TableFeatureUse);
    const keys = [...new Set(present.flatMap((other) => Object.keys(other.options ?? {})))];
    const options: Record<string, unknown> = {};
    for (const key of keys) {
      const picked = present.map((other) => other.options?.[key]);
      if (picked.some((value) => value === undefined)) notes.push(`Option "${key}" of "${feature.name}" is not set on every screen, so it is not in the template.`);
      else options[key] = shared(`Option "${key}" of "${feature.name}"`, `${camel(feature.name)}${pascal(key)}`, picked, has);
    }
    tools.push(Object.keys(options).length > 0 ? { name: feature.name, options } : { name: feature.name });
  }
  for (const table of tables.slice(1)) {
    for (const feature of table.features) {
      if (!first.features.some((entry) => entry.name === feature.name)) notes.push(`"${feature.name}" is on ${features[tables.indexOf(table)] as string} and not on ${features[0] as string}, so it is not in the template.`);
    }
  }

  const actions: unknown[] = [];
  for (const action of first.rowActions) {
    const others = tables.map((table) => table.rowActions.find((entry) => entry.id === action.id));
    const has = tables.map((_, index) => index).filter((index) => others[index]);
    const lacking = tables.map((_, index) => index).filter((index) => !others[index]);
    // Deleting is left out by itself where the API has no DELETE endpoint.
    if (lacking.some((index) => !(action.kind === "delete" && !(tables[index] as TableDef).query.remove))) {
      notes.push(`Row action "${action.id}" is on ${has.map((index) => features[index]).join(", ")} only, so it is not in the template. Add it per table under overrides.rowActions.`);
      continue;
    }
    if (lacking.length > 0) notes.push(`Row action "${action.id}" is in the template; ${lacking.map((index) => features[index]).join(", ")} will not get it, because the API there has no DELETE endpoint.`);
    const present = has.map((index) => others[index] as RowAction);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(action) as (keyof RowAction)[]) {
      const picked = present.map((other) => other[key]);
      out[key] = key === "id" ? action.id : shared(`"${key}" of row action "${action.id}"`, `${camel(action.id)}${pascal(key)}`, picked, has);
    }
    actions.push(out);
  }

  const body: Record<string, unknown> = { columns, features: tools, rowActions: actions };
  for (const key of ["pageSizes", "pageSize", "density"] as const) {
    body[key] = first[key];
    if (!tables.every((table) => same(table[key], first[key]))) notes.push(`${key} differs between the screens; the template takes ${JSON.stringify(first[key])} from ${features[0] as string}. Set another under overrides.${key}.`);
  }
  if (first.defaultSort && tables.every((table) => table.defaultSort === first.defaultSort)) {
    const field = first.defaultSort.replace(/^-/, "");
    body.defaultSort = params[field] ? { param: field, ...(first.defaultSort.startsWith("-") ? { desc: true } : {}) } : first.defaultSort;
  }

  const template = { format: SCHEMA_FORMAT, kind: "table", name, ...(description ? { description } : {}), versions: { 1: { ...(Object.keys(params).length > 0 ? { params } : {}), table: body } } } as TableTemplateDef;
  return { template, notes, usages: schemas.map((schema, index) => ({ feature: schema.feature, params: values[index] as Record<string, ParamValue> })) };
}

export function templateFile(template: TemplateDef, exportName: string): string {
  const what = template.kind === "form" ? "forms" : "tables";
  const body = printTs(template).replace(/^(\s+)"(\d+)": \{/gm, "$1$2: {");
  return `import { defineTemplate } from "${PACKAGE_NAME}";

/**
 * The "${template.name}" template: one arrangement for many ${what}. A ${template.kind} that uses it keeps its own
 * ${template.kind === "form" ? "fields" : "columns"} and names this template, a version, and which of them play the parts under \`params\`.
 * Change it here and every ${template.kind} on that version follows. For a change that could break one, copy the
 * newest version to the next number, change the copy, and run \`ftg template upgrade ${template.name}\`.
 */
export const ${exportName} = defineTemplate(${body});
`;
}

const applyCommand = (name: string, usage: { feature: string; params: Record<string, ParamValue> }) =>
  `ftg template apply ${name} --feature ${usage.feature}${((pairs: string[]) => (pairs.length > 0 ? ` --param ${pairs.join(",")}` : ""))(
    Object.entries(usage.params)
      .filter(([param, value]) => param !== value)
      .map(([param, value]) => `${param}=${Array.isArray(value) ? value.join(",") : String(value)}`),
  )}`;

export async function runTemplateExtract(options: TemplateExtractOptions): Promise<CommandResult> {
  const { loaded, templates, schemas } = await open(options.cwd);
  if (options.features.length === 0) throw new CliError({ code: "MISSING_FLAG", flag: "features", message: "Name the features whose forms or tables the template is made from.", fix: "ftg template extract <feature> <feature> --name <name>" });
  if (!options.name) throw new CliError({ code: "MISSING_FLAG", flag: "name", message: "Missing --name: what the template is called.", fix: "Pass --name in kebab-case, for example --name crud-list." });
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(options.name)) throw new CliError({ code: "NAME_INVALID", message: `"${options.name}" is not a kebab-case name.`, fix: 'Use lower-case words with dashes: "crud-list".' });
  if (templates.some((entry) => entry.template.name === options.name)) throw new CliError({ code: "TEMPLATE_EXISTS", message: `A template named "${options.name}" already exists.`, fix: "Choose another name, or change that template in its file." });
  const picked = options.features.map((name) => {
    const matches = schemas.filter((schema) => schema.feature === name);
    if (matches.length === 0) findFeatures(schemas, [name]);
    return matches;
  });
  const kinds = new Set(picked.flatMap((matches) => matches.map((match) => match.kind)));
  const kind: "form" | "table" = picked.every((matches) => matches.some((match) => match.kind === "form")) ? "form" : "table";
  const chosen = picked.map((matches) => matches.find((match) => match.kind === kind));
  if (chosen.some((entry) => !entry)) throw new CliError({ code: "TEMPLATE_KIND", message: "These features are not all forms, or all tables.", fix: `A template arranges one kind. Name only forms or only tables (found: ${[...kinds].join(" and ")}).` });

  const extracted = (kind === "form" ? extractForm : extractTable)(options.name, options.description, chosen as FoundSchema[], options.params);
  const exportName = `${camel(options.name)}Template`;
  const file = path.join(templatesDir(loaded), `${options.name}.template.ts`);
  const rel = relativePosix(loaded.projectRoot, file);
  if (existsSync(file)) throw new CliError({ code: "TEMPLATE_EXISTS", file: rel, message: `${rel} already exists.`, fix: "Choose another name, or delete the file." });
  if (chosen.length < 2 && !options.params) extracted.notes.unshift("One screen has nothing to be compared with, so no field became a parameter: the template only carries its arrangement. Name the fields that matter with --params, or pass a second feature.");
  const written = await writeFiles([{ path: file, rel, content: templateFile(extracted.template, exportName), kind: "generated" }], options.dryRun);
  return {
    ok: true,
    command: "template extract",
    dryRun: Boolean(options.dryRun),
    name: options.name,
    kind,
    file: rel,
    export: exportName,
    template: extracted.template,
    usages: extracted.usages.map((usage) => ({ ...usage, command: applyCommand(options.name as string, usage) })),
    notes: extracted.notes,
    files: written,
    next: `The screens are not changed yet. Read ${rel}, give the parameters names that say what they are for, then run the \`ftg template apply\` commands.`,
  };
}

// ---------------------------------------------------------------------------------------------
// What ftg validate says about templates
// ---------------------------------------------------------------------------------------------

/** Problems of the template files themselves, and of templates nothing uses. */
export function templateFileProblems(templates: FoundTemplate[], known: { widgets: Set<string>; cells: Set<string>; features: Set<string> }): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const seen = new Map<string, string>();
  for (const entry of templates) {
    const where = { file: entry.rel, export: entry.exportName };
    for (const { severity, ...problem } of checkTemplate(entry.template)) (severity === "error" ? errors : warnings).push({ ...problem, ...where });
    const name = entry.template?.name;
    if (typeof name === "string") {
      if (seen.has(name)) errors.push({ ...where, code: "TEMPLATE_DUPLICATE", message: `Two templates are named "${name}" (the other is in ${seen.get(name) as string}).`, fix: "Rename one of them." });
      seen.set(name, entry.rel);
    }
    for (const [number, version] of Object.entries(entry.template?.versions ?? {})) {
      const at = `version ${number} of "${String(name)}"`;
      const body = version as { form?: { sections?: { fields?: Record<string, unknown>[] }[] }; table?: { columns?: Record<string, unknown>[]; features?: { name?: unknown }[] } };
      for (const slot of (body.form?.sections ?? []).flatMap((section) => section.fields ?? [])) {
        if (typeof slot.widget === "string" && !known.widgets.has(slot.widget)) errors.push({ ...where, code: "WIDGET_UNKNOWN", widget: slot.widget, message: `${at} sets the widget "${slot.widget}", which is not registered.`, fix: `Use one of: ${[...known.widgets].join(", ")}.` });
      }
      for (const slot of body.table?.columns ?? []) {
        if (typeof slot.cell === "string" && !known.cells.has(slot.cell)) errors.push({ ...where, code: "CELL_UNKNOWN", cell: slot.cell, message: `${at} sets the cell "${slot.cell}", which is not registered.`, fix: `Use one of: ${[...known.cells].join(", ")}.` });
      }
      for (const feature of body.table?.features ?? []) {
        if (typeof feature.name === "string" && !known.features.has(feature.name)) errors.push({ ...where, code: "TABLE_FEATURE_UNKNOWN", feature: feature.name, message: `${at} lists the table feature "${feature.name}", which is not registered.`, fix: `Use one of: ${[...known.features].join(", ")}.` });
      }
    }
  }
  return { errors, warnings };
}
