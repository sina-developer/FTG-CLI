import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { cellMetaByName } from "../../cells/metas";
import type { QueryDef, TableDef } from "../../core/table-types";
import { accessKeys, declaresAccess, type AccessDef } from "../../core/access";
import { latestVersion, templateRecord } from "../../core/template";
import { builtinTransforms } from "../../core/transforms";
import { tableFeatureMetaByName } from "../../table-features/metas";
import type { Condition, FieldDef, FieldView, FormDef, ModelDef, OperationDef } from "../../core/types";
import { SCHEMA_FORMAT } from "../../core/version";
import { isFixedWidget, widgetMetaByName } from "../../widgets/metas";
import { projectMetaList, projectMetas } from "../project/widgets";
import { hashText } from "../openapi/load";
import { findProjectRoot, importProjectModule, loadConfig } from "../project/config";
import { findFiles } from "../project/layout";
import type { CommandResult, Problem } from "../util/output";
import { relativePosix } from "../util/paths";
import { waitForWriters } from "../write";
import { readOptionsFile } from "../gen/options";
import { accessSchema, discoverEntities, fullUpdateWarnings, readIndex, requiredFieldWarnings } from "./access";
import type { SourceFile } from "./generate";
import { loadTemplates, templateFileProblems } from "./template";

const message = z.object({ key: z.string().min(1), default: z.string() });

const fieldDef: z.ZodType = z.lazy(() =>
  z.looseObject({
    type: z.enum(["string", "integer", "number", "boolean", "date", "datetime", "enum", "object", "array"]),
    required: z.boolean(),
    nullable: z.boolean().optional(),
    values: z.array(z.string()).optional(),
    fields: z.record(z.string(), fieldDef).optional(),
    items: fieldDef.optional(),
  }),
);

const transformStep = z.looseObject({ kind: z.string().min(1), field: z.string().min(1) });
const shape = z.looseObject({ fields: z.record(z.string(), fieldDef) });

/** A Model is the entity schema only. */
const modelSchema = z.looseObject({
  format: z.number().int().positive(),
  entity: z.string().min(1),
  schema: z.string().optional(),
  fields: z.record(z.string(), fieldDef),
});

/** An operation is the API contract of one form. */
const operationSchema = z.looseObject({
  format: z.number().int().positive(),
  id: z.string().min(1),
  api: z.string().min(1),
  entity: z.string().min(1),
  kind: z.enum(["create", "update", "patch"]),
  method: z.enum(["POST", "PUT", "PATCH"]),
  path: z.string().startsWith("/"),
  write: shape,
  toForm: z.array(transformStep),
  toWrite: z.array(transformStep),
});

/** A query is the API contract of one table. */
const querySchema = z.looseObject({
  format: z.number().int().positive(),
  id: z.string().min(1),
  api: z.string().min(1),
  entity: z.string().min(1),
  kind: z.literal("list"),
  method: z.literal("GET"),
  path: z.string().startsWith("/"),
  pagination: z.looseObject({ style: z.enum(["page", "offset", "none"]) }),
  filters: z.record(z.string(), fieldDef),
  response: z.looseObject({ itemsPath: z.string() }),
  rowId: z.string().min(1),
});

const tableSchema = z.looseObject({
  format: z.number().int().positive(),
  id: z.string().min(1),
  model: z.looseObject({ entity: z.string().min(1), fields: z.record(z.string(), fieldDef) }),
  query: querySchema,
  columns: z
    .array(
      z.looseObject({
        name: z.string().min(1),
        cell: z.string().min(1),
        header: message,
        width: z.number().positive().optional(),
        aggregate: z.enum(["sum", "avg", "min", "max", "count"]).optional(),
        groupable: z.boolean().optional(),
      }),
    )
    .min(1),
  filters: z.array(z.looseObject({ name: z.string().min(1), control: z.enum(["text", "select", "boolean", "number", "date"]), label: message, dataSource: z.string().optional() })),
  rowActions: z.array(z.looseObject({ id: z.string().min(1), label: message, kind: z.enum(["navigate", "delete", "custom"]) })),
  features: z.array(z.looseObject({ name: z.string().min(1) })),
  pageSizes: z.array(z.number().int().positive()).min(1),
  pageSize: z.number().int().positive(),
  density: z.enum(["comfortable", "compact"]),
  empty: z.object({ title: message, description: message.optional() }),
});

const fieldView = z.looseObject({
  name: z.string().min(1),
  widget: z.string().min(1),
  label: message,
  placeholder: message.optional(),
  help: message.optional(),
  span: z.number().int().min(1).max(4).optional(),
  dataSource: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
  choices: z.array(z.object({ value: z.string(), label: message })).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

const formSchema = z.looseObject({
  format: z.number().int().positive(),
  id: z.string().min(1),
  model: modelSchema,
  operation: operationSchema,
  layout: z.looseObject({ type: z.enum(["grid", "tabs", "wizard"]), columns: z.number().int().min(1).max(4) }),
  sections: z.array(z.looseObject({ id: z.string().min(1), title: message.optional(), description: message.optional(), fields: z.array(fieldView) })).min(1),
  rules: z.array(z.looseObject({ field: z.string().min(1) })).optional(),
  submit: z.object({ label: message }),
});

/**
 * Whether a widget can do its job on a field: it holds that kind of value, and the view gives it
 * the options it cannot work without. Only widgets that say what they need are checked.
 */
type FitContext = { fields: Record<string, FieldDef>; views: Set<string>; uploaders: Set<string>; warnings: Problem[] };

function widgetFit(view: { widget: string; options?: Record<string, unknown> }, field: FieldDef | undefined, at: Record<string, unknown>, where: string, context?: FitContext): Problem[] {
  const meta = projectMetas()[view.widget];
  const out: Problem[] = [];
  if (!meta) return out;
  if (field && meta.types && !(meta.types as string[]).includes(field.type)) {
    out.push({ ...at, code: "WIDGET_TYPE_MISMATCH", widget: view.widget, message: `Widget "${view.widget}" on ${where} cannot hold a field of type "${field.type}" (it is for: ${meta.types.join(", ")}).`, fix: `Use a widget made for "${field.type}" fields: ${widgetsFor(field.type).join(", ") || "a widget of your own"}.` });
  }
  // A widget that covers another field of the form (the last day of a range): that field must be there.
  for (const other of context ? (meta.fields?.(view as FieldView) ?? []) : []) {
    if (!context?.fields[other]) {
      out.push({ ...at, code: "WIDGET_FIELD_UNKNOWN", widget: view.widget, message: `Widget "${view.widget}" on ${where} names "${other}", which is not a field of the form.`, fix: `Use one of: ${Object.keys(context?.fields ?? {}).join(", ")}.` });
    } else if (!context.views.has(other)) {
      out.push({ ...at, code: "WIDGET_FIELD_NOT_IN_FORM", widget: view.widget, message: `Widget "${view.widget}" on ${where} fills "${other}", but that field has no view, so it is not part of the form and would not be sent.`, fix: `Add { name: "${other}", widget: "hidden", label: … } to a section.` });
    }
  }
  // A file that is not sent with the form has to be sent somewhere first.
  if ((view.widget === "file" || view.widget === "image") && field) {
    const binary = (field.type === "array" ? field.items?.format : field.format) === "binary";
    const upload = view.options?.upload;
    if (!binary && typeof upload !== "string") {
      out.push({ ...at, code: "FILE_NEEDS_UPLOADER", widget: view.widget, message: `${where} is not a file in the API (format: binary), so widget "${view.widget}" has to send its file first and keep what comes back.`, fix: 'Add options: { upload: "<name>" } to the field and register an uploader of that name on the provider.' });
    } else if (typeof upload === "string" && context && !context.uploaders.has(upload)) {
      context.warnings.push({ ...at, code: "UPLOADER_UNREGISTERED", message: `${where} sends its file through uploader "${upload}", which is not registered yet.`, fix: `Pass <FtgProvider uploaders={{ "${upload}": upload }}> and list the name under registry.uploaders in ftg.config.ts.` });
    }
  }
  for (const key of meta.requires ?? []) {
    const value = view.options?.[key];
    if (value === undefined || value === null || value === "") {
      out.push({ ...at, code: "WIDGET_OPTION_MISSING", widget: view.widget, option: key, message: `Widget "${view.widget}" on ${where} needs "options.${key}".`, fix: `Add options: { ${key}: … } to the field.` });
    }
  }
  return out;
}

/** Built-in widgets that can hold a kind of field. */
function widgetsFor(type: string): string[] {
  return projectMetaList()
    .filter((meta) => !meta.hidden && (meta.types as string[] | undefined)?.includes(type))
    .map((meta) => meta.name);
}

function conditionFields(condition: Condition | undefined, out: string[] = []): string[] {
  if (!condition) return out;
  if ("and" in condition) condition.and.forEach((entry) => conditionFields(entry, out));
  else if ("or" in condition) condition.or.forEach((entry) => conditionFields(entry, out));
  else out.push(condition.field);
  return out;
}

function findFunction(value: unknown, trail = ""): string | undefined {
  if (typeof value === "function") return trail || "(root)";
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const found = findFunction(item, trail ? `${trail}.${key}` : key);
      if (found) return found;
    }
  }
  return undefined;
}

export type ValidateResult = CommandResult & { errors: Problem[]; warnings: Problem[] };

/** Checks everything ftg or a person wrote under the ftg root. Reads only. */
export async function runValidate(options: { cwd: string }): Promise<ValidateResult> {
  const projectRoot = findProjectRoot(options.cwd);
  const loaded = await loadConfig(projectRoot);
  const { config, root } = loaded;
  const rel = (absolute: string) => relativePosix(projectRoot, absolute);
  const errors: Problem[] = [];
  const warnings: Problem[] = [];

  // Another ftg command may be writing right now; files read halfway through that do not agree with each other.
  if (!(await waitForWriters(projectRoot))) {
    warnings.push({ code: "WRITE_IN_PROGRESS", message: "Another ftg command is still writing into this project, so some files may have been read before it finished.", fix: "Run `ftg validate` again once the other command is done." });
  }

  // A widget of the project that shares its name with a built-in: say which of the two is drawing.
  for (const name of config.registry?.widgets ?? []) {
    if (!widgetMetaByName[name]) continue;
    if (isFixedWidget(name)) {
      warnings.push({ code: "WIDGET_NAME_FIXED", file: "ftg.config.ts", widget: name, message: `The project registers a widget named "${name}", but that built-in cannot be replaced: ftg's is used and yours is ignored.`, fix: "Give your widget another name and use that name in your forms." });
    } else {
      warnings.push({ code: "WIDGET_SHADOWS_BUILTIN", file: "ftg.config.ts", widget: name, message: `The project registers a widget named "${name}", and ftg now has a built-in with that name. Yours keeps drawing its fields; ftg's is not used in this project.`, fix: `Nothing to do if that is what you want. To use ftg's "${name}", remove yours from the registry and from registry.widgets.` });
    }
  }

  // `defaultWidgets` swaps one input type for another in newly generated forms: both sides must exist.
  const knownWidgets = new Set([...Object.keys(widgetMetaByName), ...(config.registry?.widgets ?? [])]);
  for (const [from, to] of Object.entries(config.defaultWidgets ?? {})) {
    for (const name of [from, to]) {
      if (name === from ? !widgetMetaByName[name] : !knownWidgets.has(name)) {
        errors.push({ code: "DEFAULT_WIDGET_UNKNOWN", file: "ftg.config.ts", widget: String(name), message: `defaultWidgets names "${String(name)}", which is not ${name === from ? "a built-in widget" : "a widget ftg knows"}.`, fix: `Use one of: ${Object.keys(widgetMetaByName).join(", ")}${name === from ? "" : ", or a widget listed under registry.widgets"}.` });
      }
    }
  }

  if (!existsSync(path.join(root, "ftg.ui.ts"))) {
    errors.push({ code: "UI_MISSING", file: rel(path.join(root, "ftg.ui.ts")), message: "The UI kit injection file is missing.", fix: "Run `ftg init` to create it." });
  }
  // (Whether ftg.ui.ts has the table parts is checked after the scan, once it is known that a table exists.)
  for (const [name, api] of Object.entries(config.apis)) {
    if (!existsSync(path.resolve(projectRoot, api.conventions))) {
      errors.push({ code: "CONVENTIONS_MISSING", file: api.conventions, message: `API "${name}" has no conventions file.`, fix: "Run `ftg init` to create it." });
    }
  }

  let catalog: Record<string, string> | undefined;
  const catalogPath = path.join(loaded.messagesDir, `${config.defaultLocale}.json`);
  try {
    catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as Record<string, string>;
  } catch {
    if (existsSync(catalogPath)) errors.push({ code: "MESSAGES_UNREADABLE", file: rel(catalogPath), message: "The message catalog is not valid JSON.", fix: "Fix the JSON syntax." });
  }

  const widgets = new Set([...Object.keys(widgetMetaByName), ...(config.registry?.widgets ?? [])]);
  const transforms = new Set([...Object.keys(builtinTransforms), ...(config.registry?.transforms ?? [])]);
  const dataSources = new Set(config.registry?.dataSources ?? []);

  // Schemas live with the features and entities that own them, so they are found by scanning.
  const scan = (suffixes: string[]) => [...new Set(loaded.layout.scanRoots.flatMap((scanRoot) => findFiles(scanRoot, suffixes)))].sort();
  // Choices ftg loads by itself are registered by being generated; the provider gets them through options.gen.ts.
  const optionFiles = scan([".options.gen.ts"]);
  const listed = existsSync(path.join(root, "options.gen.ts")) ? readFileSync(path.join(root, "options.gen.ts"), "utf8") : "";
  for (const file of optionFiles) {
    const known = readOptionsFile(file);
    if (!known) continue;
    dataSources.add(known.name);
    if (!new RegExp(`\\b${known.exportName}\\b`).test(listed)) {
      warnings.push({ code: "OPTIONS_NOT_LISTED", file: rel(file), message: `"${known.name}" is generated but missing from ${config.root}/options.gen.ts, so the provider does not get it.`, fix: "Run the generate command again: it rebuilds the list." });
    }
  }
  const unregisteredSource = (name: string) => `Write a loader named "${name}" in ${config.root}/registry/index.ts, pass it to <FtgProvider dataSources>, and list the name under registry.dataSources in ftg.config.ts. When the spec has a list endpoint for these records (GET /${name.replace(/\.options$/, "")}s), generating again writes the loader for you.`;
  const sourceFiles = scan([".source.json"]);
  let formCount = 0;
  let modelCount = 0;
  let operationCount = 0;
  let tableCount = 0;
  let accessCount = 0;
  const tableIds = new Map<string, string>();
  const cells = new Set([...Object.keys(cellMetaByName), ...(config.registry?.cells ?? [])]);
  const tableFeatures = new Set([...Object.keys(tableFeatureMetaByName), ...(config.registry?.tableFeatures ?? [])]);
  const actionNames = new Set(config.registry?.actions ?? []);
  const formIds = new Map<string, string>();
  /** Templates some form or table is arranged by. */
  const templatesInUse = new Set<string>();

  // Generated files must be exactly what ftg wrote.
  for (const sourceFile of sourceFiles) {
    try {
      const source = JSON.parse(readFileSync(sourceFile, "utf8")) as SourceFile;
      for (const [relative, recorded] of Object.entries(source.files ?? {})) {
        const generated = path.resolve(projectRoot, relative);
        if (!relative.endsWith(".gen.ts") || !existsSync(generated)) continue;
        if (hashText(readFileSync(generated, "utf8")) !== recorded) {
          errors.push({
            code: "GEN_EDITED",
            file: relative,
            message: "A generated file was edited by hand; the edit is lost on the next generation.",
            fix: `Move the change into ${path.basename(relative).replace(".gen.ts", ".ts")} as an override, then regenerate.`,
          });
        }
      }
      for (const [id, operation] of Object.entries(source.operations ?? {})) {
        if (operation.form && !existsSync(path.resolve(projectRoot, operation.form))) {
          warnings.push({
            code: "FORM_FILE_MISSING",
            file: rel(sourceFile),
            operation: id,
            message: `The form of "${id}" was generated at ${operation.form}, which no longer exists (moved or deleted).`,
            fix: `Regenerate it, or pass --feature ${id}=<new feature> if the feature was renamed.`,
          });
        }
      }
    } catch {
      errors.push({ code: "SOURCE_UNREADABLE", file: rel(sourceFile), message: "The provenance file is not valid JSON.", fix: "Regenerate the entity to rewrite it." });
    }
  }

  for (const file of scan([".model.ts", ".api.ts", ".form.ts", ".table.ts"])) {
    const name = path.basename(file);
    let exported: Record<string, unknown>;
    try {
      exported = await importProjectModule(file, projectRoot);
    } catch (error) {
      errors.push({
        code: "SCHEMA_UNLOADABLE",
        file: rel(file),
        message: `Could not load the file: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
        fix: "Schemas are plain data. Fix the syntax or import error; register functions and components by name instead of importing them here.",
      });
      continue;
    }

    for (const [exportName, value] of Object.entries(exported)) {
      if (!value || typeof value !== "object") continue;
      // Feature and entity folders also hold hand-written files; only ftg schemas are checked.
      if (!("format" in value) && !("fields" in value) && !("sections" in value) && !("columns" in value)) continue;
      const where = { file: rel(file), export: exportName };
      const fn = findFunction(value);
      if (fn) {
        errors.push({ ...where, code: "NOT_SERIALIZABLE", message: `"${exportName}" contains a function at ${fn}.`, fix: "Register the function (transform, data source, action) and reference it by name." });
        continue;
      }

      // A form or table arranged by a template: what does not fit, and whether the template has moved on.
      const used = templateRecord(value);
      if (used) {
        templatesInUse.add(used.template?.name);
        for (const { severity, ...problem } of used.problems) (severity === "error" ? errors : warnings).push({ ...where, ...problem });
        const newest = latestVersion(used.template);
        if (used.use.version < newest && used.template.versions?.[used.use.version]) {
          warnings.push({
            ...where,
            code: "TEMPLATE_OUTDATED",
            template: used.template.name,
            message: `"${exportName}" is on version ${String(used.use.version)} of the "${used.template.name}" template; the newest is ${String(newest)}.`,
            fix: `See what would change here with \`ftg template upgrade ${used.template.name} --dry-run\`, then run it without --dry-run.`,
          });
        }
      }

      if (name.endsWith(".model.ts")) {
        modelCount += 1;
        const parsed = modelSchema.safeParse(value);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            errors.push({ ...where, code: "MODEL_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "A model holds only the entity schema: { format, entity, fields }. Correct the override in this file, or regenerate the model." });
          }
          continue;
        }
        const model = value as ModelDef;
        if (model.format > SCHEMA_FORMAT) {
          errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${model.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
        }
        continue;
      }

      if (name.endsWith(".api.ts") && (value as { kind?: unknown }).kind === "list") {
        operationCount += 1;
        const parsed = querySchema.safeParse(value);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            errors.push({ ...where, code: "QUERY_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "Correct the override in this file, or regenerate the table." });
          }
          continue;
        }
        const query = value as QueryDef;
        if (query.format > SCHEMA_FORMAT) {
          errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${query.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
        }
        if (!config.apis[query.api]) {
          errors.push({ ...where, code: "API_UNKNOWN", message: `"${query.id}" belongs to API "${query.api}", which ftg.config.ts does not name.`, fix: `Add "${query.api}" under \`apis\` in ftg.config.ts.` });
        }
        continue;
      }

      if (name.endsWith(".table.ts")) {
        tableCount += 1;
        const parsed = tableSchema.safeParse(value);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            errors.push({ ...where, code: "TABLE_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "Correct the value at that path." });
          }
          continue;
        }
        const table = value as TableDef;
        if (table.format > SCHEMA_FORMAT) {
          errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${table.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
        }
        const duplicateTable = tableIds.get(table.id);
        if (duplicateTable) errors.push({ ...where, code: "TABLE_ID_DUPLICATE", message: `Table id "${table.id}" is also used in ${duplicateTable}; the two would share one remembered column layout.`, fix: "Give each table its own id." });
        else tableIds.set(table.id, rel(file));
        if (table.query.entity !== table.model.entity) {
          errors.push({ ...where, code: "TABLE_ENTITY_MISMATCH", message: `The table pairs the "${table.model.entity}" model with "${table.query.id}", a list of "${table.query.entity}".`, fix: "Use the model and the api definition of the same entity." });
        }

        for (const filter of table.filters) {
          if (filter.dataSource && !dataSources.has(filter.dataSource)) {
            warnings.push({ ...where, code: "DATA_SOURCE_UNREGISTERED", message: `Filter "${filter.name}" loads its choices from data source "${filter.dataSource}", which is not registered yet; the filter will have no choices.`, fix: unregisteredSource(filter.dataSource) });
          }
        }
        const seenColumns = new Set<string>();
        for (const column of table.columns) {
          const at = { ...where, column: column.name };
          if (seenColumns.has(column.name)) errors.push({ ...at, code: "COLUMN_DUPLICATE", message: `Column "${column.name}" appears more than once.`, fix: "Give each column its own name; use `path` to show the same field twice." });
          seenColumns.add(column.name);
          const root = (column.path ?? column.name).split(".")[0] as string;
          if (!table.model.fields[root]) {
            errors.push({ ...at, code: "COLUMN_UNKNOWN", message: `Column "${column.name}" shows "${root}", which is not a field of ${table.model.entity} (the API may have removed or renamed it).`, fix: `Remove the column, or use one of: ${Object.keys(table.model.fields).join(", ")}.` });
          }
          if (!cells.has(column.cell)) {
            errors.push({ ...at, code: "CELL_UNKNOWN", cell: column.cell, message: `Unknown cell "${column.cell}" on column "${column.name}".`, fix: `Use a built-in cell (${Object.keys(cellMetaByName).join(", ")}), or register yours and list it under registry.cells in ftg.config.ts.` });
          }
          if (catalog) {
            for (const entry of [column.header, ...(column.choices ?? []).map((choice) => choice.label)]) {
              if (!(entry.key in catalog)) warnings.push({ ...at, code: "MESSAGE_MISSING", key: entry.key, message: `Message key "${entry.key}" is not in ${rel(catalogPath)}; the default text is shown.`, fix: `Add "${entry.key}": "${entry.default}" to the catalog.` });
            }
          }
        }
        for (const filter of table.filters) {
          if (!table.query.filters[filter.name]) {
            errors.push({ ...where, code: "FILTER_UNKNOWN", filter: filter.name, message: `Filter "${filter.name}" is not a query parameter of "${table.query.id}", so it would be ignored by the API.`, fix: `Remove it, or use one of: ${Object.keys(table.query.filters).join(", ") || "(this endpoint has no filters)"}.` });
          }
        }
        if (!table.model.fields[table.query.rowId]) {
          errors.push({ ...where, code: "ROW_ID_UNKNOWN", message: `rowId "${table.query.rowId}" is not a field of the rows, so rows could not be told apart.`, fix: "Set rowId in the api file to a field every row has." });
        }

        const enabled = new Set(table.features.map((feature) => feature.name));
        for (const feature of table.features) {
          const meta = tableFeatureMetaByName[feature.name];
          if (!tableFeatures.has(feature.name)) {
            errors.push({ ...where, code: "TABLE_FEATURE_UNKNOWN", feature: feature.name, message: `Unknown table feature "${feature.name}".`, fix: `Use a built-in feature (${Object.keys(tableFeatureMetaByName).join(", ")}), or register yours and list it under registry.tableFeatures in ftg.config.ts.` });
            continue;
          }
          const available = meta?.available?.(table.query, { model: table.model }) ?? true;
          if (available !== true) {
            errors.push({ ...where, code: "TABLE_FEATURE_UNAVAILABLE", feature: feature.name, message: `"${feature.name}" is on, but ${available}.`, fix: `Remove "${feature.name}" from features, or add what it needs to the API.` });
          }
          for (const other of meta?.conflicts ?? []) {
            if (enabled.has(other) && feature.name < other) {
              errors.push({ ...where, code: "TABLE_FEATURE_CONFLICT", message: `"${feature.name}" and "${other}" are both on. ${meta?.conflictReason ?? "A table either pages or scrolls."}`, fix: "Remove one of the two from features." });
            }
          }
        }
        if (!enabled.has("pagination") && !enabled.has("virtual-scroll") && table.query.pagination.style !== "none") {
          warnings.push({ ...where, code: "TABLE_FIRST_PAGE_ONLY", message: "The API is paged, but the table has neither pagination nor virtual scrolling, so only the first page can be seen.", fix: 'Add { name: "pagination" } or { name: "virtual-scroll" } to features.' });
        }
        // ---- totals, grouping, tree rows, row details
        const optionsOf = (name: string): Record<string, unknown> => table.features.find((feature) => feature.name === name)?.options ?? {};
        const columnNames = table.columns.map((column) => column.name);
        for (const column of table.columns) {
          if (!column.aggregate || column.aggregate === "count") continue;
          const field = table.model.fields[(column.path ?? column.name).split(".")[0] as string];
          const numeric = field?.type === "integer" || field?.type === "number";
          const ordered = numeric || field?.type === "date" || field?.type === "datetime" || field?.type === "string";
          if ((column.aggregate === "sum" || column.aggregate === "avg") && !numeric && !column.path) {
            warnings.push({ ...where, code: "AGGREGATE_NOT_A_NUMBER", column: column.name, message: `Column "${column.name}" asks for a ${column.aggregate}, but "${column.name}" is not a number, so its total stays empty.`, fix: 'Use "count", "min" or "max", or remove `aggregate` from the column.' });
          } else if (!ordered && !column.path) {
            warnings.push({ ...where, code: "AGGREGATE_NOT_ORDERED", column: column.name, message: `Column "${column.name}" asks for a ${column.aggregate}, but its values have no order.`, fix: 'Use "count", or remove `aggregate` from the column.' });
          }
        }
        if (enabled.has("totals") && !table.columns.some((column) => column.aggregate)) {
          warnings.push({ ...where, code: "TABLE_TOTALS_EMPTY", message: "The totals row is on, but no column has an `aggregate`, so the row would be empty.", fix: 'Add `aggregate: "sum"` to a column, or remove "totals" from features.' });
        }
        if (enabled.has("grouping")) {
          const by = optionsOf("grouping").by;
          if (!table.columns.some((column) => column.groupable)) {
            warnings.push({ ...where, code: "TABLE_GROUPING_EMPTY", message: "Grouping is on, but no column is `groupable`, so the Group by menu is not shown.", fix: 'Add `groupable: true` to a column, or remove "grouping" from features.' });
          }
          if (by !== undefined && !table.columns.some((column) => column.name === by && column.groupable)) {
            errors.push({ ...where, code: "TABLE_GROUP_UNKNOWN", message: `The table starts grouped by "${String(by)}", which is not a groupable column.`, fix: `Use one of: ${table.columns.filter((column) => column.groupable).map((column) => column.name).join(", ") || "(no column is groupable yet)"}.` });
          }
        }
        if (enabled.has("tree")) {
          const tree = optionsOf("tree");
          const fieldAt = (value: unknown) => (typeof value === "string" ? table.model.fields[value.split(".")[0] as string] : undefined);
          if (typeof tree.children !== "string" && typeof tree.parent !== "string") {
            errors.push({ ...where, code: "TABLE_TREE_SOURCE", message: "Tree rows are on, but the feature does not say where a row's children are.", fix: 'Set options: { children: "<list field>" } for rows that hold their children, or { parent: "<field>" } for rows that name their parent.' });
          } else if (typeof tree.children === "string" && fieldAt(tree.children)?.type !== "array") {
            errors.push({ ...where, code: "TABLE_TREE_SOURCE", message: `Tree rows read children from "${tree.children}", which is not a list field of ${table.model.entity}.`, fix: `Use a field that holds a list of rows, or switch to { parent: "<field>" }.` });
          } else if (typeof tree.parent === "string" && typeof tree.children !== "string") {
            if (!fieldAt(tree.parent)) {
              errors.push({ ...where, code: "TABLE_TREE_SOURCE", message: `Tree rows read the parent from "${tree.parent}", which is not a field of ${table.model.entity}.`, fix: `Use one of: ${Object.keys(table.model.fields).join(", ")}.` });
            } else if (table.query.pagination.style !== "none") {
              errors.push({ ...where, code: "TABLE_TREE_PAGED", message: "Rows name their parent, but the API is paged, so a row's parent can be on another page and the tree would be broken.", fix: "Use an endpoint that returns the whole list, or one that returns children inside each row." });
            }
          }
          if (typeof tree.column === "string" && !columnNames.includes(tree.column)) {
            errors.push({ ...where, code: "TABLE_TREE_COLUMN", message: `The tree's arrows are set to column "${tree.column}", which the table does not have.`, fix: `Use one of: ${columnNames.join(", ")}.` });
          }
        }
        if (enabled.has("row-expand")) {
          const listed = optionsOf("row-expand").columns;
          for (const name of Array.isArray(listed) ? listed : []) {
            if (!columnNames.includes(String(name))) {
              errors.push({ ...where, code: "TABLE_DETAIL_COLUMN_UNKNOWN", column: String(name), message: `Row details list "${String(name)}", which is not a column of this table.`, fix: `Use any of: ${columnNames.join(", ")}.` });
            }
          }
        }
        if (enabled.has("pivot")) {
          const pivot = optionsOf("pivot");
          const dimensions = table.columns.filter((column) => column.groupable).map((column) => column.name);
          const measures = table.columns.filter((column) => column.aggregate).map((column) => column.name);
          if (dimensions.length < 2) {
            warnings.push({ ...where, code: "TABLE_PIVOT_EMPTY", message: "The pivot view is on, but fewer than two columns are `groupable`, so the Pivot button is not shown.", fix: 'Add `groupable: true` to two columns, or remove "pivot" from features.' });
          }
          for (const side of ["rows", "columns"] as const) {
            if (pivot[side] !== undefined && !dimensions.includes(String(pivot[side]))) {
              errors.push({ ...where, code: "TABLE_PIVOT_UNKNOWN", message: `The pivot's ${side} are set to "${String(pivot[side])}", which is not a groupable column.`, fix: `Use one of: ${dimensions.join(", ") || "(no column is groupable yet)"}.` });
            }
          }
          if (pivot.rows !== undefined && pivot.rows === pivot.columns) {
            errors.push({ ...where, code: "TABLE_PIVOT_UNKNOWN", message: `The pivot has "${String(pivot.rows)}" both down the side and across the top.`, fix: "Name two different columns." });
          }
          if (pivot.value !== undefined && pivot.value !== "#count" && !measures.includes(String(pivot.value))) {
            errors.push({ ...where, code: "TABLE_PIVOT_UNKNOWN", message: `The pivot's value is set to "${String(pivot.value)}", which is not a column with an \`aggregate\`.`, fix: `Use "#count" for a count of rows, or one of: ${measures.join(", ") || "(no column has an aggregate yet)"}.` });
          }
        }
        if (enabled.has("row-edit") || enabled.has("batch-edit")) {
          const edit = table.edit as { operation?: { id?: string; write?: { fields?: Record<string, unknown> } }; fields?: { name: string; widget: string }[] } | undefined;
          const written = edit?.operation?.write?.fields;
          if (!edit || !written || !Array.isArray(edit.fields)) {
            errors.push({ ...where, code: "TABLE_EDIT_MISSING", message: 'Editing rows is on, but the table has no `edit` block saying which endpoint saves a row and how its fields are edited.', fix: 'Run `ftg generate table` again with "row-edit" or "batch-edit" among the features, or remove the feature.' });
          } else {
            for (const view of edit.fields) {
              if (!written[view.name]) {
                errors.push({ ...where, code: "TABLE_EDIT_FIELD_UNKNOWN", field: view.name, message: `"${view.name}" is edited in place, but it is not a field of "${edit.operation?.id}" (the API may have removed or renamed it).`, fix: `Remove it from edit.fields, or use one of: ${Object.keys(written).join(", ")}.` });
              }
              if (!widgets.has(view.widget)) {
                errors.push({ ...where, code: "WIDGET_UNKNOWN", field: view.name, widget: view.widget, message: `Unknown widget "${view.widget}" on "${view.name}" in edit.fields.`, fix: `Use a built-in widget (${Object.keys(widgetMetaByName).join(", ")}), or register yours and list it under registry.widgets in ftg.config.ts.` });
              }
            }
          }
        }
        if (enabled.has("bulk-actions") && !enabled.has("row-selection")) {
          warnings.push({ ...where, code: "TABLE_BULK_WITHOUT_SELECTION", message: "The bulk actions bar is on, but rows cannot be selected, so it never shows.", fix: 'Add { name: "row-selection" } to features, or remove "bulk-actions".' });
        }
        for (const action of table.rowActions) {
          if (action.kind === "navigate" && !action.to) errors.push({ ...where, code: "ACTION_INVALID", action: action.id, message: `Row action "${action.id}" navigates but has no \`to\`.`, fix: 'Add a URL template, for example to: "/users/{id}/edit".' });
          if (action.kind === "delete" && !table.query.remove) warnings.push({ ...where, code: "ACTION_UNAVAILABLE", action: action.id, message: `Row action "${action.id}" deletes, but the API has no DELETE endpoint, so it is not shown.`, fix: "Remove the action, or set `remove` in the api file." });
          if (action.kind === "custom" && !actionNames.has(action.id)) warnings.push({ ...where, code: "ACTION_UNREGISTERED", action: action.id, message: `Row action "${action.id}" has no registered handler yet; choosing it does nothing.`, fix: `Pass it to <FtgProvider actions> and list "${action.id}" under registry.actions in ftg.config.ts.` });
        }
        continue;
      }

      if (name.endsWith(".api.ts")) {
        operationCount += 1;
        const parsed = operationSchema.safeParse(value);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            errors.push({ ...where, code: "OPERATION_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "Correct the override in this file, or regenerate the feature." });
          }
          continue;
        }
        const operation = value as OperationDef;
        if (operation.format > SCHEMA_FORMAT) {
          errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${operation.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
        }
        if (!config.apis[operation.api]) {
          errors.push({ ...where, code: "API_UNKNOWN", message: `"${operation.id}" belongs to API "${operation.api}", which ftg.config.ts does not name.`, fix: `Add "${operation.api}" under \`apis\` in ftg.config.ts.` });
        }
        for (const step of [...operation.toForm, ...operation.toWrite]) {
          if (!transforms.has(step.kind)) {
            errors.push({ ...where, code: "TRANSFORM_UNKNOWN", operation: operation.id, field: step.field, message: `Unknown transform "${step.kind}" on "${step.field}".`, fix: `Use a built-in transform (${Object.keys(builtinTransforms).join(", ")}) or list "${step.kind}" under registry.transforms in ftg.config.ts.` });
          }
        }
        for (const [fieldName, field] of Object.entries(operation.write.fields)) {
          if (!field.pattern) continue;
          try {
            new RegExp(field.pattern);
          } catch {
            errors.push({ ...where, code: "PATTERN_INVALID", operation: operation.id, field: fieldName, message: `The pattern of "${fieldName}" is not a valid JavaScript regular expression.`, fix: "Ask the backend for a pattern without lookbehind or possessive quantifiers, or override it in this file." });
          }
        }
        continue;
      }

      // A form file.
      formCount += 1;
      const parsed = formSchema.safeParse(value);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({ ...where, code: "FORM_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "Correct the value at that path." });
        }
        continue;
      }
      const form = value as FormDef;
      const model = form.model as ModelDef | undefined;
      if (form.format > SCHEMA_FORMAT) {
        errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${form.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
      }
      const duplicateOf = formIds.get(form.id);
      if (duplicateOf) errors.push({ ...where, code: "FORM_ID_DUPLICATE", message: `Form id "${form.id}" is also used in ${duplicateOf}.`, fix: "Give each form its own id." });
      else formIds.set(form.id, rel(file));

      const operation = form.operation;
      if (model && operation.entity !== model.entity) {
        errors.push({ ...where, code: "FORM_ENTITY_MISMATCH", message: `The form pairs the "${model.entity}" model with "${operation.id}", an operation of "${operation.entity}".`, fix: "Use the model and the api definition of the same entity." });
      }

      const seen = new Set<string>();
      for (const section of form.sections) {
        for (const view of section.fields) {
          const at = { ...where, field: view.name };
          if (seen.has(view.name)) errors.push({ ...at, code: "FIELD_DUPLICATE", message: `"${view.name}" appears more than once in the form.`, fix: "Keep one entry per field." });
          seen.add(view.name);
          if (!operation.write.fields[view.name]) {
            errors.push({ ...at, code: "FIELD_UNKNOWN", message: `"${view.name}" is not a field of "${operation.id}" (the API may have removed or renamed it).`, fix: `Remove it from the form, or use one of: ${Object.keys(operation.write.fields).join(", ")}.` });
          }
          if (!widgets.has(view.widget)) {
            errors.push({ ...at, code: "WIDGET_UNKNOWN", widget: view.widget, message: `Unknown widget "${view.widget}" on "${view.name}".`, fix: `Use a built-in widget (${Object.keys(widgetMetaByName).join(", ")}), or register yours and list it under registry.widgets in ftg.config.ts.` });
          }
          errors.push(...widgetFit(view, operation.write.fields[view.name], at, `"${view.name}"`, { fields: operation.write.fields, views: new Set(form.sections.flatMap((entry) => entry.fields.map((item) => item.name))), uploaders: new Set(config.registry?.uploaders ?? []), warnings }));
          if (view.dataSource && !dataSources.has(view.dataSource)) {
            warnings.push({ ...at, code: "DATA_SOURCE_UNREGISTERED", message: `"${view.name}" loads its options from data source "${view.dataSource}", which is not registered yet; the field will have no options.`, fix: unregisteredSource(view.dataSource) });
          }
          if (view.columns) {
            // The columns of a list describe a line of it; those of an object drawn field by field, the object itself.
            const owner = operation.write.fields[view.name];
            const lineFields = (owner?.type === "object" ? owner.fields : owner?.items?.fields) ?? {};
            const names = new Set(view.columns.map((column) => column.name));
            for (const column of view.columns) {
              const inLine = { ...at, column: column.name };
              if (!lineFields[column.name] && !column.compute) {
                errors.push({ ...inLine, code: "LINE_COLUMN_UNKNOWN", message: `Column "${column.name}" of "${view.name}" is not a field of a line (the API may have removed or renamed it).`, fix: `Remove the column, give it a \`compute\`, or use one of: ${Object.keys(lineFields).join(", ") || "(the lines have no fields)"}.` });
              }
              if (!widgets.has(column.widget)) {
                errors.push({ ...inLine, code: "WIDGET_UNKNOWN", widget: column.widget, message: `Unknown widget "${column.widget}" on column "${column.name}" of "${view.name}".`, fix: `Use a built-in widget (${Object.keys(widgetMetaByName).join(", ")}), or register yours and list it under registry.widgets in ftg.config.ts.` });
              }
              if (!column.compute) errors.push(...widgetFit(column, lineFields[column.name], inLine, `column "${column.name}" of "${view.name}"`));
              for (const source of column.compute?.of ?? []) {
                if (!lineFields[source] && !names.has(source)) {
                  errors.push({ ...inLine, code: "LINE_COMPUTE_UNKNOWN", message: `Column "${column.name}" of "${view.name}" is worked out from "${source}", which is not a field of a line.`, fix: `Use fields of the line: ${Object.keys(lineFields).join(", ")}.` });
                }
              }
              if (column.dataSource && !dataSources.has(column.dataSource)) {
                warnings.push({ ...inLine, code: "DATA_SOURCE_UNREGISTERED", message: `Column "${column.name}" of "${view.name}" loads its options from data source "${column.dataSource}", which is not registered yet; the column will have no options.`, fix: unregisteredSource(column.dataSource) });
              }
            }
          }
          for (const dependency of view.dependsOn ?? []) {
            if (!operation.write.fields[dependency]) errors.push({ ...at, code: "DEPENDS_ON_UNKNOWN", message: `"${view.name}" depends on "${dependency}", which is not a field of the form.`, fix: "Use an existing field name in dependsOn." });
          }
          if (catalog) {
            const keys = [view.label, view.placeholder, view.help, ...(view.choices ?? []).map((choice) => choice.label)].filter((entry) => entry !== undefined);
            const drawn = !projectMetas()[view.widget]?.hidden;
            for (const entry of keys) {
              if (drawn && !(entry.key in catalog)) warnings.push({ ...at, code: "MESSAGE_MISSING", key: entry.key, message: `Message key "${entry.key}" is not in ${rel(catalogPath)}; the default text is shown.`, fix: `Add "${entry.key}": "${entry.default}" to the catalog.` });
            }
          }
        }
      }

      for (const [fieldName, field] of Object.entries(operation.write.fields)) {
        if (field.required && !seen.has(fieldName)) {
          errors.push({ ...where, code: "FIELD_MISSING", field: fieldName, message: `"${fieldName}" is required by "${operation.id}" but is not in the form, so every submit would fail.`, fix: `Add { name: "${fieldName}", … } to a section. Use widget "hidden" for values the user does not type.` });
        }
      }
      for (const rule of form.rules ?? []) {
        const referenced = [rule.field, ...conditionFields(rule.visibleWhen), ...conditionFields(rule.disabledWhen), ...conditionFields(rule.requiredWhen)];
        for (const fieldName of referenced) {
          if (!operation.write.fields[fieldName]) errors.push({ ...where, code: "RULE_FIELD_UNKNOWN", field: fieldName, message: `A rule references "${fieldName}", which is not a field of the form.`, fix: "Use an existing field name in the rule." });
        }
      }
    }
  }

  if (tableCount > 0 && existsSync(path.join(root, "ftg.ui.ts")) && !/\bTableRow\b/.test(readFileSync(path.join(root, "ftg.ui.ts"), "utf8"))) {
    errors.push({ code: "UI_TABLE_PARTS_MISSING", file: rel(path.join(root, "ftg.ui.ts")), message: "The project has tables, but ftg.ui.ts does not provide the components they draw with.", fix: "Run `ftg generate table` again to see the lines to add, or add Table, Checkbox, DropdownMenu, Badge, Skeleton and Dialog parts to the ui object." });
  }

  // Access files: who can see and change what, per entity.
  const accessPaths = scan([".access.ts"]);
  if (accessPaths.length > 0) {
    const entities = await discoverEntities(loaded);
    const index = await readIndex(loaded);
    const indexFile = rel(path.join(root, "access.gen.ts"));
    const catalogKeys = config.registry?.permissionKeys ? new Set(config.registry.permissionKeys) : undefined;
    const owners = new Map<string, string>();
    if (index && "problem" in index) {
      errors.push({ code: "ACCESS_INDEX_UNLOADABLE", file: indexFile, message: `The access index could not be loaded: ${index.problem}`, fix: "Run `ftg access sync` to rewrite it." });
    }

    for (const file of accessPaths) {
      const where = { file: rel(file) };
      let exported: Record<string, unknown>;
      try {
        exported = await importProjectModule(file, projectRoot);
      } catch (error) {
        errors.push({ ...where, code: "ACCESS_UNLOADABLE", message: `Could not load the file: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`, fix: "Access rules are plain data. Fix the syntax or import error." });
        continue;
      }
      const value = Object.values(exported).find((entry) => entry && typeof entry === "object" && "entity" in entry);
      if (!value) {
        errors.push({ ...where, code: "ACCESS_INVALID", message: "The file exports no access definition.", fix: "Export one: `export const invoiceAccess = defineAccess({ format: 1, entity: \"invoice\", … })`, or delete the file." });
        continue;
      }
      const fn = findFunction(value);
      if (fn) {
        errors.push({ ...where, code: "NOT_SERIALIZABLE", message: `The access definition contains a function at ${fn}.`, fix: "Rules are data: permission keys, not code. Decide in your permission adapter instead." });
        continue;
      }
      const parsed = accessSchema.safeParse(value);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({ ...where, code: "ACCESS_INVALID", path: issue.path.join("."), message: `${issue.path.join(".")}: ${issue.message}`, fix: "A requirement is { key }, { all: […] } or { any: […] }. Or set the rule again with `ftg access set`." });
        }
        continue;
      }
      accessCount += 1;
      const access = value as AccessDef;
      if (access.format > SCHEMA_FORMAT) errors.push({ ...where, code: "FORMAT_UNSUPPORTED", message: `Schema format ${access.format} is newer than this ftg supports (${SCHEMA_FORMAT}).`, fix: "Upgrade ftg." });
      const other = owners.get(access.entity);
      if (other) errors.push({ ...where, code: "ACCESS_DUPLICATE", message: `"${access.entity}" already has access rules in ${other}; only one file per entity is used.`, fix: "Merge the two files into one." });
      else owners.set(access.entity, rel(file));

      if (index && "entities" in index ? !index.entities.includes(access.entity) : !index) {
        errors.push({ ...where, code: "ACCESS_NOT_INDEXED", message: `The rules of "${access.entity}" are not in ${indexFile}, so the app does not apply them.`, fix: "Run `ftg access sync`." });
      }

      for (const key of accessKeys(access)) {
        if (catalogKeys && !catalogKeys.has(key)) {
          errors.push({ ...where, code: "PERMISSION_KEY_UNKNOWN", key, message: `Permission key "${key}" is not in registry.permissionKeys, so no user could ever have it.`, fix: "Fix the typo, or add the key to registry.permissionKeys in ftg.config.ts." });
        }
      }

      const info = entities.find((entry) => entry.entity === access.entity);
      if (!info) {
        errors.push({ ...where, code: "ACCESS_ENTITY_UNKNOWN", message: `These rules are for "${access.entity}", which is not an entity of this project, so nothing uses them.`, fix: entities.length > 0 ? `Use one of: ${entities.map((entry) => entry.entity).join(", ")}.` : "Generate the entity first: `ftg create`." });
        continue;
      }
      for (const name of Object.keys(access.fields ?? {})) {
        if (!info.fields.includes(name)) {
          errors.push({ ...where, code: "ACCESS_FIELD_UNKNOWN", field: name, message: `The rule for field "${name}" matches nothing: "${access.entity}" has no such field (the API may have renamed it), so the field it was protecting is open.`, fix: `Rename the rule to the field's new name, or remove it. Fields: ${info.fields.join(", ")}.` });
        }
      }
      for (const id of Object.keys(access.operations ?? {})) {
        if (!info.operations.some((operation) => operation.id === id)) {
          errors.push({ ...where, code: "ACCESS_OPERATION_UNKNOWN", operation: id, message: `The rule for endpoint "${id}" matches nothing: "${access.entity}" has no form or table of it.`, fix: `Use one of: ${info.operations.map((operation) => operation.id).join(", ") || "(none generated yet)"}.` });
        }
      }
      // A rule for a section no form has protects nothing.
      for (const id of Object.keys(access.sections ?? {})) {
        const known = info.sections.some((section) => section.id === id || `${section.operation}:${section.id}` === id);
        if (!known) errors.push({ ...where, code: "ACCESS_SECTION_UNKNOWN", section: id, message: `The rule for section "${id}" matches nothing: no form of "${access.entity}" has such a section, so what it was protecting is open.`, fix: `Use one of: ${[...new Set(info.sections.map((section) => section.id))].join(", ") || "(no forms generated yet)"}.` });
      }
      for (const id of Object.keys(access.slots ?? {})) {
        if (!info.slots.includes(id)) warnings.push({ ...where, code: "ACCESS_SLOT_UNUSED", message: `No table of "${access.entity}" has a part named "${id}", so this rule limits nothing.`, fix: info.slots.length > 0 ? `Known names: ${info.slots.join(", ")}.` : "Remove the rule, or name the slot in a table's row-expand feature." });
      }
      for (const id of Object.keys(access.actions ?? {})) {
        if (!info.actions.some((action) => action.id === id)) {
          warnings.push({ ...where, code: "ACCESS_ACTION_UNUSED", action: id, message: `No table of "${access.entity}" has a row action or tool named "${id}", so this rule limits nothing.`, fix: info.actions.length > 0 ? `Known names: ${info.actions.map((action) => action.id).join(", ")}.` : "Remove the rule, or add the action to a table." });
        }
      }
      warnings.push(...requiredFieldWarnings(info, access, rel(file)), ...fullUpdateWarnings(info, access, rel(file)));
    }
  }

  // Strict mode: every form, table and action says who may use it, or says that everyone may.
  if (config.access?.strict === true) {
    for (const info of await discoverEntities(loaded)) {
      const file = existsSync(info.file) ? rel(info.file) : undefined;
      const missing = [
        ...info.operations.filter((operation) => !declaresAccess(info.access, "operation", operation.id)).map((operation) => ({ kind: operation.kind === "list" ? "table" : operation.kind === "delete" ? "endpoint" : "form", name: operation.id, flag: `--operation ${operation.id} --require "${info.entity}.${operation.kind === "list" ? "view" : operation.kind}"` })),
        ...info.actions.filter((action) => !declaresAccess(info.access, "action", action.id)).map((action) => ({ kind: action.what, name: action.id, flag: `--action ${action.id} --require "${info.entity}.${action.id}"` })),
      ];
      for (const entry of missing) {
        errors.push({
          code: "ACCESS_UNDECLARED",
          ...(file ? { file } : {}),
          entity: info.entity,
          message: `Strict mode: the ${entry.kind} "${entry.name}" of "${info.entity}" does not say who may use it.`,
          fix: `Limit it: ` + "`" + `ftg access set ${info.entity} ${entry.flag}` + "`" + `. Or declare it open to everyone who can see the entity: ` + "`" + `ftg access set ${info.entity} --public ${entry.name}` + "`" + `.`,
        });
      }
    }
  }

  // The template files themselves.
  const found = await loadTemplates(loaded);
  errors.push(...found.problems);
  const about = templateFileProblems(found.templates, { widgets, cells, features: tableFeatures });
  errors.push(...about.errors);
  warnings.push(...about.warnings);
  for (const entry of found.templates) {
    if (typeof entry.template?.name === "string" && !templatesInUse.has(entry.template.name)) {
      warnings.push({ code: "TEMPLATE_UNUSED", file: entry.rel, template: entry.template.name, message: `No form or table uses the "${entry.template.name}" template.`, fix: `Put it on a screen with \`ftg template apply ${entry.template.name} --feature <feature>\`, or delete the file.` });
    }
  }

  return {
    ok: errors.length === 0,
    command: "validate",
    checked: { entities: sourceFiles.length, models: modelCount, operations: operationCount, forms: formCount, tables: tableCount, access: accessCount, templates: found.templates.length },
    errors,
    warnings,
  };
}
