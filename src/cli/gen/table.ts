import { cellMetaByName, pickCell } from "../../cells/metas";
import type { ColumnView, FilterView, RowAction, TableDef, TableFeatureUse } from "../../core/table-types";
import type { FieldDef, FieldView, OperationDef } from "../../core/types";
import { PACKAGE_NAME, SCHEMA_FORMAT } from "../../core/version";
import { tableFeatureMetaByName, tableFeatureMetas } from "../../table-features/metas";
import { detectTree } from "../../table-features/tree/detect";
import { buildResource, type Diagnostic } from "../openapi/ir";
import type { ListIR } from "../openapi/list";
import type { LoadedSpec } from "../openapi/load";
import { CliError } from "../util/output";
import { camel, humanize, kebab, pascal } from "../util/paths";
import { printTs, raw } from "../util/print-ts";
import { buildFormView, dataSourceName } from "./form";
import { layoutPresets } from "./layouts";

/** How many columns a generated table shows before the rest start hidden. */
const VISIBLE_COLUMNS = 8;
const PAGE_SIZES = [10, 20, 50, 100];

export type TableView = {
  /** The feature folder that owns this table (kebab-case). */
  feature: string;
  id: string;
  /** Export name of the schema, e.g. `listUsersTable`. */
  exportName: string;
  /** Export name of the feature's api definition, e.g. `listUsersApi`. */
  apiExport: string;
  /** Name of the thin React component, e.g. `ListUsersTable`. */
  componentName: string;
  /** File name of the component without extension, e.g. `list-users-table`. */
  componentFile: string;
  columns: ColumnView[];
  filters: FilterView[];
  rowActions: RowAction[];
  features: TableFeatureUse[];
  pageSizes: number[];
  pageSize: number;
  defaultSort?: string;
  empty: TableDef["empty"];
  /** Editing a row in place: the endpoint and its fields. Set when the table has `row-edit`. */
  edit?: TableEdit;
  /** Message keys this table needs, with their default text. */
  messages: Record<string, string>;
  warnings: Diagnostic[];
};

export type TableEdit = {
  /** Export name of the endpoint description in the api file, e.g. `listUsersEditApiGen`. */
  exportName?: string;
  operation: OperationDef;
  /** One view per field of the request, as a form of the same endpoint would have. */
  fields: FieldView[];
  messages: Record<string, string>;
  warnings: Diagnostic[];
};

/**
 * What editing a row in place needs, read from the endpoint that saves one row: its request
 * body, how a row maps to it, and the input each field gets. The same description an edit form
 * of that endpoint is generated from. Undefined when the list has no such endpoint, or it has no JSON body.
 */
export function editFor(spec: LoadedSpec, list: ListIR, api: string, defaultWidgets?: Record<string, string>): TableEdit | undefined {
  const update = list.query.update;
  if (!update) return undefined;
  let ir;
  try {
    ir = buildResource(spec, list.tag, [update.operationId], api, { defaultWidgets });
  } catch (error) {
    if (error instanceof CliError) return undefined;
    throw error;
  }
  const operation = ir.operations[update.operationId];
  if (!operation) return undefined;
  const form = buildFormView(ir, update.operationId, layoutPresets[0] as (typeof layoutPresets)[number]);
  // A cell has no layout: the width of a field in a form means nothing here.
  // A cell is one line high and narrow: a choice becomes a dropdown, long text a single line, and an
  // amount a plain number (the column already says what it is; the currency label would crowd the input).
  const inCell: Record<string, string> = { radio: "select", segmented: "select", textarea: "text", money: "number", slider: "number", stepper: "number", "checkbox-group": "multi-select", "transfer-list": "multi-select" };
  const fields = form.sections.flatMap((section) => section.fields).map(({ span: _span, ...view }) => ({ ...view, widget: inCell[view.widget] ?? view.widget }));
  const prefixes = [`${ir.resource}.field.`, `${ir.resource}.enum.`];
  const messages = Object.fromEntries(Object.entries(form.messages).filter(([key]) => prefixes.some((prefix) => key.startsWith(prefix))));
  return { operation, fields, messages, warnings: ir.warnings };
}

/** What a feature can and cannot do on this endpoint. */
export function featureChoices(ir: ListIR): { name: string; title: string; description: string; group: string; default: boolean; unavailable?: string }[] {
  return tableFeatureMetas.map((meta) => {
    const available = meta.available?.(ir.query, { model: ir.model }) ?? true;
    return {
      name: meta.name,
      title: meta.title,
      description: meta.description,
      group: meta.group,
      default: meta.default && available === true,
      ...(available === true ? {} : { unavailable: available }),
    };
  });
}

export const defaultFeatures = (ir: ListIR): string[] => featureChoices(ir).filter((choice) => choice.default).map((choice) => choice.name);

/**
 * Checks a list of feature names against the registry and the endpoint, and puts them in
 * registry order so the same choices always produce the same file.
 */
export function resolveFeatures(ir: ListIR, names: string[]): string[] {
  const choices = featureChoices(ir);
  const chosen = new Set(names);
  for (const name of chosen) {
    const choice = choices.find((entry) => entry.name === name);
    if (!choice) {
      throw new CliError({
        code: "TABLE_FEATURE_UNKNOWN",
        message: `Unknown table feature "${name}".`,
        fix: `Use any of: ${choices.map((entry) => entry.name).join(", ")}.`,
      });
    }
    if (choice.unavailable) {
      throw new CliError({
        code: "TABLE_FEATURE_UNAVAILABLE",
        message: `"${name}" cannot be used on "${ir.query.id}": ${choice.unavailable}.`,
        fix: `Leave "${name}" out, or add what it needs to the spec.`,
        operation: ir.query.id,
      });
    }
    for (const other of tableFeatureMetaByName[name]?.conflicts ?? []) {
      if (chosen.has(other)) {
        throw new CliError({
          code: "TABLE_FEATURE_CONFLICT",
          message: `"${name}" and "${other}" cannot be on together.`,
          fix: `Choose one of them. ${tableFeatureMetaByName[name]?.conflictReason ?? "Pagination shows pages; virtual scrolling shows one long list."}`,
        });
      }
    }
  }
  return choices.filter((choice) => chosen.has(choice.name)).map((choice) => choice.name);
}

/** Numbers that identify or label something are not added up. */
const NOT_A_QUANTITY = /(^|_)(id|code|year|version|zip|postcode|phone|number|no|index|order|position|rank|level)$/i;

/** What the totals row shows for a column by default: sums of amounts and quantities, nothing else. */
function defaultAggregate(name: string, field: FieldDef, rowId: string): "sum" | undefined {
  if (field.type !== "integer" && field.type !== "number") return undefined;
  if (field.money) return "sum";
  return name === rowId || NOT_A_QUANTITY.test(name) || /Id$/.test(name) ? undefined : "sum";
}

/** The default View of one list endpoint: a column per field, the API's filters, and the chosen features. */
export function buildTableView(ir: ListIR, feature: string, featureNames: string[], edit?: TableEdit): TableView {
  const entity = ir.resource;
  const base = feature.replace(/-table$/, "") || feature;
  const messages: Record<string, string> = {};
  const warnings: Diagnostic[] = [];
  const say = (key: string, text: string) => {
    messages[key] = text;
    return { key, default: text };
  };

  const names = resolveFeatures(ir, featureNames);
  const chosen = (name: string) => names.includes(name);
  // Totals and group headings both read a column's `aggregate`.
  const summed = chosen("totals") || chosen("grouping") || chosen("pivot");
  // A pivot is made of the same columns grouping offers: one goes down the side, one across the top.
  const grouped = chosen("grouping") || chosen("pivot");
  const edited = chosen("row-edit") || chosen("batch-edit");

  const columns: ColumnView[] = [];
  /** The field that holds the rows under a row, when the list is a tree. */
  const treeSource = detectTree(ir.model, ir.query.rowId);
  const nested = treeSource && "children" in treeSource ? treeSource.children : undefined;
  for (const [name, field] of Object.entries(ir.model.fields)) {
    const title = ir.hints[name]?.title ?? humanize(name);
    const column: ColumnView = { name, cell: "text", header: say(`${entity}.field.${name}`, title) };
    if (field.type === "array") {
      const items = field.items;
      if (items?.type === "object") {
        // A list of references (tags, roles) shows their names. A list of anything else (the lines of an invoice) is not a column.
        const label = ["name", "title", "label", "code"].find((key) => items.fields?.[key]);
        // Nor is the list a tree is built from: rows under a row, not names to show.
        if (!label || !items.fields?.id || name === nested || Object.keys(items.fields).length > 6) continue;
        column.cell = "list";
        column.options = { label };
      } else if (items && ["string", "integer", "number", "enum"].includes(items.type)) {
        column.cell = "list";
        if (items.type === "enum" && items.values) {
          column.choices = items.values.map((value) => ({ value, label: say(`${entity}.enum.${name}.${value}`, ir.hints[name]?.enumLabels?.[value] ?? humanize(value)) }));
        }
      } else continue;
      column.width = cellMetaByName.list?.width;
    } else if (field.type === "object") {
      // A reference to another entity shows its name; an object with nothing to show is skipped.
      const label = ["name", "title", "label", "code"].find((key) => field.fields?.[key]);
      if (!label) continue;
      column.path = `${name}.${label}`;
      // Rows that point at the same record make a natural group.
      if (grouped) column.groupable = true;
    } else {
      column.cell = pickCell(field, name).name;
      if (field.type === "enum" && field.values) {
        column.choices = field.values.map((value) => ({ value, label: say(`${entity}.enum.${name}.${value}`, ir.hints[name]?.enumLabels?.[value] ?? humanize(value)) }));
      }
      if (grouped && (field.type === "enum" || field.type === "boolean")) column.groupable = true;
      const aggregate = summed ? defaultAggregate(name, field, ir.query.rowId) : undefined;
      if (aggregate) column.aggregate = aggregate;
    }
    // Technical fields are there when wanted, but do not take space by default.
    if (name === ir.query.rowId || name === "version" || columns.filter((entry) => !entry.hidden).length >= VISIBLE_COLUMNS) column.hidden = true;
    columns.push(column);
  }
  if (columns.every((column) => column.hidden) && columns[0]) columns[0].hidden = undefined;

  const filters: FilterView[] = Object.entries(ir.query.filters).map(([param, field]) => {
    const target = field.field ? ir.model.fields[field.field] : undefined;
    const title = ir.filterHints[param]?.title ?? (field.field ? ir.hints[field.field]?.title : undefined) ?? humanize(param);
    const filter: FilterView = {
      name: param,
      control: field.type === "enum" ? "select" : field.type === "boolean" ? "boolean" : field.type === "date" || field.type === "datetime" ? "date" : field.type === "integer" || field.type === "number" ? "number" : "text",
      label: say(`${entity}.filter.${param}`, title),
    };
    if (field.relation) {
      // A filter by another record offers that record's names, from the data source a form field of the same name uses.
      filter.control = "select";
      filter.dataSource = dataSourceName(param);
    }
    if (field.type === "enum" && field.values) {
      // The same enum as a row field shares that field's labels.
      const shared = field.field && target?.type === "enum";
      filter.choices = field.values.map((value) => ({
        value,
        label: say(
          shared ? `${entity}.enum.${field.field}.${value}` : `${entity}.filter.${param}.${value}`,
          ir.filterHints[param]?.enumLabels?.[value] ?? (field.field ? ir.hints[field.field]?.enumLabels?.[value] : undefined) ?? humanize(value),
        ),
      }));
    }
    return filter;
  });

  for (const name of Object.keys(ir.query.sort?.fields ?? {})) {
    if (!columns.some((column) => column.name === name)) {
      warnings.push({
        code: "SORT_FIELD_NOT_A_COLUMN",
        operation: ir.query.id,
        field: name,
        message: `The API can sort by "${name}", but the rows have no field of that name, so no column offers it.`,
        fix: `Ask the backend to name sort values after row fields, or add a column named "${name}" to the table.`,
      });
    }
  }

  const rowActions: RowAction[] = [];
  if (ir.editable) {
    rowActions.push({ id: "edit", label: say("ftg.action.edit", "Edit"), kind: "navigate", to: `${ir.path}/{${ir.query.rowId}}/edit` });
  }
  if (ir.query.remove) {
    rowActions.push({ id: "delete", label: say("ftg.action.delete", "Delete"), kind: "delete", destructive: true, bulk: true });
  }

  if (chosen("totals") && !columns.some((column) => column.aggregate)) {
    warnings.push({
      code: "TOTALS_NO_COLUMN",
      operation: ir.query.id,
      message: "The totals row is on, but no column is an amount or a quantity, so it would be empty.",
      fix: 'Add `aggregate: "sum"` (or "avg", "min", "max", "count") to a column in the table file, or leave "totals" out.',
    });
  }
  if (chosen("grouping") && !columns.some((column) => column.groupable)) {
    warnings.push({
      code: "GROUPING_NO_COLUMN",
      operation: ir.query.id,
      message: "Grouping is on, but no column is a choice, a yes/no or a reference, so there is nothing to group by.",
      fix: 'Add `groupable: true` to a column in the table file, or leave "grouping" out.',
    });
  }
  if (chosen("pivot") && columns.filter((column) => column.groupable).length < 2) {
    warnings.push({
      code: "PIVOT_NEEDS_TWO_COLUMNS",
      operation: ir.query.id,
      message: "The pivot view is on, but it needs two columns to summarize by (choices, yes/no fields or references), and the rows have fewer.",
      fix: 'Add `groupable: true` to two columns in the table file, or leave "pivot" out.',
    });
  }
  if (edited && edit) Object.assign(messages, edit.messages);
  const tree = chosen("tree") ? detectTree(ir.model, ir.query.rowId) : undefined;
  // Where to load the rows under a row, and the field that says whether a row has any.
  const countField = ["hasChildren", "childCount", "childrenCount", "children_count", "has_children"].find((key) => ir.model.fields[key]);
  const lazyTree = ir.query.children ? { load: ir.query.children.path, ...(countField ? { hasChildren: countField } : {}) } : {};
  const optionsFor = (name: string): Record<string, unknown> | undefined => {
    if (name === "virtual-scroll") return { height: 560 };
    // Where the form for a new record is. The same shape as the Edit action's page.
    if (name === "create") return { to: `${ir.path}/new` };
    // Where the children are, and how many levels are open at the start.
    if (name === "tree" && tree) return { ...tree, expand: 1, ...lazyTree };
    // No children inside the rows: they come from their own endpoint, when a parent is opened.
    if (name === "tree" && ir.query.children) return { children: "children", expand: 0, ...lazyTree };
    // A parent row usually already holds the sum of its children.
    if (name === "totals" && tree) return { of: "roots" };
    return undefined;
  };
  const virtual = names.includes("virtual-scroll");
  const maxSize = "maxSize" in ir.query.pagination ? ir.query.pagination.maxSize : undefined;
  const pageSizes = PAGE_SIZES.filter((size) => maxSize === undefined || size <= maxSize);
  if (pageSizes.length === 0 && maxSize) pageSizes.push(maxSize);
  // Scrolling loads bigger chunks than a page a person reads.
  const preferred = virtual ? 100 : 20;
  const pageSize = pageSizes.includes(preferred) ? preferred : (pageSizes[pageSizes.length - 1] ?? preferred);
  const noun = humanize(kebab(ir.path.split("/").filter(Boolean).pop() ?? entity)).toLowerCase();

  return {
    feature,
    id: `${entity}.list`,
    exportName: `${camel(base)}Table`,
    apiExport: `${camel(base)}Api`,
    componentName: `${pascal(base)}Table`,
    componentFile: `${base}-table`,
    columns,
    filters,
    rowActions,
    features: names.map((name) => {
      const options = optionsFor(name);
      return options ? { name, options } : { name };
    }),
    pageSizes,
    pageSize,
    empty: { title: say(`${entity}.list.empty`, `No ${noun} found`), description: say(`${entity}.list.emptyHint`, "Try changing the search or the filters.") },
    ...(edited && edit ? { edit: { ...edit, exportName: `${camel(base)}EditApiGen` } } : {}),
    messages,
    warnings,
  };
}

export function queryGenFile(ir: ListIR, view: TableView, specSource: string): string {
  return `// Generated by ftg from ${specSource} (${ir.query.id}).
// Do not edit: this file is rewritten on every generation. Put changes in ${view.feature}.api.ts.
import { ${view.edit ? "defineOperation, " : ""}defineQuery } from "${PACKAGE_NAME}";

export const ${view.apiExport}Gen = defineQuery(${printTs(ir.query)});
${
  view.edit
    ? `
/** The endpoint a row is saved through when it is edited in place: its request body and how a row maps to it. */
export const ${view.edit.exportName} = defineOperation(${printTs(view.edit.operation)});
`
    : ""
}`;
}

export function queryFile(view: TableView): string {
  const base = `${view.apiExport}Gen`;
  return `import { extendQuery } from "${PACKAGE_NAME}";
import { ${base} } from "./${view.feature}.api.gen";

/**
 * The API side of the ${view.feature} table: the generated contract plus your overrides. This file
 * is yours; ftg creates it once and never rewrites it. Only the keys you name change:
 *
 *   pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 1 },
 *   rowId: "code",
 */
export const ${view.apiExport} = extendQuery(${base}, {});
`;
}

export function tableFile(ir: ListIR, view: TableView, modelExport: string, modelImport: string): string {
  const table = {
    format: SCHEMA_FORMAT,
    id: view.id,
    model: raw(modelExport),
    query: raw(view.apiExport),
    columns: view.columns,
    filters: view.filters,
    rowActions: view.rowActions,
    features: view.features,
    pageSizes: view.pageSizes,
    pageSize: view.pageSize,
    density: "comfortable",
    empty: view.empty,
    ...(view.edit ? { edit: { operation: raw(view.edit.exportName as string), fields: view.edit.fields } } : {}),
  };
  const routeNote = view.rowActions.some((action) => action.kind === "navigate")
    ? `\n * The Edit action goes to \`${view.rowActions.find((action) => action.kind === "navigate")?.to}\`: change \`to\` to your app's route.`
    : "";
  return `import { defineTable } from "${PACKAGE_NAME}";
import { ${modelExport} } from "${modelImport}";
import { ${view.apiExport} } from "../api/${view.feature}.api";${view.edit ? `\nimport { ${view.edit.exportName} } from "../api/${view.feature}.api.gen";` : ""}

/**
 * View and Behavior of the "${ir.query.id}" table. Generated once as a starting point and yours to
 * edit: change columns, cells, widths, filters, row actions and features here. \`features\` is what
 * the table offers (toolbar items, pagination, column tools); remove a line to switch one off.${routeNote}
 * Regenerating asks before replacing your edits.
 */
export const ${view.exportName} = defineTable(${printTs(table)});
`;
}

/** The feature's component: a thin wrapper, so routes render a feature and not the engine. Created once. */
export function tableUiFile(view: TableView): string {
  return `"use client";

import { FtgTable, type FtgTableProps } from "${PACKAGE_NAME}/table";
import { ${view.exportName} } from "../model/${view.feature}.table";

/**
 * The ${view.feature} table. Columns, filters and features live in ../model/${view.feature}.table.ts;
 * this component is yours for anything around the table (a heading, a "New" button).
 */
export function ${view.componentName}(props: Omit<FtgTableProps, "table">) {
  return <FtgTable table={${view.exportName}} {...props} />;
}
`;
}

/** Public exports of a table feature. Created once. */
export function tableIndexFile(view: TableView): string {
  return `export { ${view.componentName} } from "./ui/${view.componentFile}";
export { ${view.exportName} } from "./model/${view.feature}.table";
`;
}

/** A terminal sketch of the table with the chosen features. */
export function sketchTable(view: TableView, title: string): string {
  const has = (name: string) => view.features.some((feature) => feature.name === name);
  const shown = view.columns.filter((column) => !column.hidden).slice(0, 5);
  const widths = shown.map((column) => Math.max(Array.from(column.header.default).length, Array.from(cellMetaByName[column.cell]?.sketch ?? "").length, 6) + 2);
  const cut = (text: string, width: number) => {
    const chars = Array.from(text);
    return chars.length >= width ? chars.slice(0, width - 1).join("") + " " : text + " ".repeat(width - chars.length);
  };
  const select = (has("row-selection") ? "[ ] " : "") + (has("row-expand") ? "+ " : "");
  const levels = has("tree") ? ["▾ ", "  ▸ ", "    "] : ["", "", ""];
  if (has("tree") && widths[0] !== undefined) widths[0] += 4;
  const actions = has("row-edit") ? " ✎ ⋯" : view.rowActions.length > 0 ? " ⋯" : "";
  const rowOf = (cells: string[]) => `${select}${cells.map((cell, index) => cut(cell, widths[index] as number)).join("")}${actions}`;

  const body: string[] = [];
  const start = [
    has("search") ? "[ Search…      ]" : "",
    has("column-search") ? "[ All columns ▾ ][ Search… ]" : "",
    has("filters") ? view.filters.slice(0, 2).map((filter) => `[ ${filter.label.default} ▾ ]`).join(" ") : "",
    has("grouping") ? "[ Group by ▾ ]" : "",
    has("pivot") ? "[ Pivot ]" : "",
    has("tree") ? "[ Expand all ]" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const end = [has("export") ? "[ Export ]" : "", has("refresh") ? "[ Refresh ]" : "", has("view") ? "[ View ▾ ]" : "", has("batch-edit") ? "[ Edit rows ]" : ""].filter(Boolean).join(" ");
  if (start || end) body.push(`${start}${start && end ? "   " : ""}${end}`, "");
  if (has("bulk-actions") && view.rowActions.some((action) => action.bulk)) body.push("2 selected  [ Delete ]  (appears when rows are selected)", "");
  body.push(rowOf(shown.map((column) => column.header.default)));
  const indent = " ".repeat(Array.from(select).length);
  const rule = `${indent}${widths.map((width) => "─".repeat(width - 1) + " ").join("")}`;
  body.push(rule);
  for (let index = 0; index < 3; index += 1) body.push(rowOf(shown.map((column, position) => (position === 0 ? levels[index] : "") + (cellMetaByName[column.cell]?.sketch ?? "…"))));
  if (has("row-expand")) body.push(`${indent}  + opens a row's details under it`);
  if (has("batch-edit")) body.push(`${indent}  "Edit rows" turns every row into inputs; changes are reviewed and saved together`);
  if (has("pivot")) body.push(`${indent}  "Pivot" swaps the rows for a summary: one column down the side, one across the top`);
  if (has("row-edit")) body.push(`${indent}  ✎ turns a row's cells into inputs; Enter saves, Escape cancels`);
  if (has("totals")) {
    body.push(rule);
    body.push(`${indent}${shown.map((column, position) => cut(position === 0 ? "Total" : column.aggregate ? (cellMetaByName[column.cell]?.sketch ?? "…") : "", widths[position] as number)).join("")}`);
  }
  if (has("virtual-scroll")) body.push("  ↕ one long list; only the rows in view are drawn");
  body.push("");
  const foot = [has("row-count") ? "10,000 rows" : "", has("pagination") ? `Rows per page [${view.pageSize} ▾]   1–${view.pageSize} of 135   ‹ ›` : ""].filter(Boolean).join("   ");
  if (foot) body.push(foot);
  const tools = [has("column-resize") ? "resize" : "", has("column-reorder") ? "reorder" : "", has("column-pin") ? "pin" : ""].filter(Boolean);
  if (tools.length > 0) body.push(`Columns: ${tools.join(", ")}${view.columns.some((column) => column.hidden) ? `; ${view.columns.filter((column) => column.hidden).length} more hidden by default` : ""}`);

  const inner = Math.max(Array.from(title).length + 4, ...body.map((line) => Array.from(line).length));
  const top = `┌─ ${title} ${"─".repeat(Math.max(0, inner - Array.from(title).length - 1))}┐`;
  const lines = body.map((line) => `│ ${line}${" ".repeat(inner - Array.from(line).length)} │`);
  return [top, ...lines, `└${"─".repeat(inner + 2)}┘`].join("\n");
}
