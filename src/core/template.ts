import type { FieldDef, FieldType, FieldView, FormDef, LayoutType, Message, ModelDef, OperationDef, Rule } from "./types";
import type { ColumnView, FilterView, QueryDef, RowAction, TableDef, TableFeatureUse } from "./table-types";
import { tableFeatureMetaByName } from "../table-features/metas";
import { SCHEMA_FORMAT } from "./version";

/**
 * Templates: one arrangement written once and used by many forms or tables.
 *
 * A form or table has two halves. One belongs to the entity: which fields there are, their
 * labels and choices, the endpoint. The other is the same on every screen of its kind: the
 * layout, where the important fields go, which tools a table has, the row actions, the page
 * size. A template holds the second half. A screen that uses it (a "usage") keeps only the
 * first half and names the template, the version it was written for, and which of its fields
 * play the parts the template asks for (its parameters).
 *
 * Everything here is plain data. `fromTemplate` works the usage out into an ordinary `FormDef`
 * or `TableDef` when the file is loaded, so the engines, `ftg validate` and the tests see a
 * normal schema.
 */

/** Stands for a parameter wherever a template would write a value: the field's name, or the value given. */
export type ParamRef = { param: string };

/** A value of a template, or a parameter standing in for it, at any depth. */
export type Templated<T> = T extends (infer U)[] ? Templated<U>[] | ParamRef : T extends object ? { [K in keyof T]: Templated<T[K]> } | ParamRef : T | ParamRef;

/** What a usage has to give for one parameter, and what fits. */
export type TemplateParam =
  | {
      /** One field of the form, or one column of the table. */
      kind: "field";
      /** The field must be of this type (or one of these). */
      type?: FieldType | FieldType[];
      /** The field must have this format (`email`, `uuid`). */
      format?: string;
      /** A usage may leave it out; everything that needs it is then left out too. */
      optional?: boolean;
      description?: string;
    }
  | {
      /** Several fields or columns, placed together. */
      kind: "fields";
      type?: FieldType | FieldType[];
      format?: string;
      optional?: boolean;
      description?: string;
    }
  | {
      /** A plain value: a route, a number of columns, a switch. */
      kind: "value";
      type: "string" | "number" | "boolean";
      /** Used when the usage gives nothing. */
      default?: string | number | boolean;
      /** The only values allowed. */
      choices?: (string | number)[];
      optional?: boolean;
      description?: string;
    };

export type ParamValue = string | string[] | number | boolean;

/** Which of the remaining fields a `rest` place takes. Without it: all of them. */
export type RestOnly = { type?: FieldType | FieldType[]; widget?: string | string[]; cell?: string | string[] };

/**
 * One place in a section: the field a parameter names, or the fields no parameter named
 * (`rest`). Every other key is a setting put on the fields that land here.
 */
export type FieldSlot = ({ param: string } | { rest: true; only?: RestOnly }) & Templated<Partial<Omit<FieldView, "name" | "columns" | "choices">>>;

/** One place in the column order, as `FieldSlot` is for forms. */
export type ColumnSlot = ({ param: string } | { rest: true; only?: RestOnly }) & Templated<Partial<Omit<ColumnView, "name" | "choices">>>;

export type FormTemplateBody = {
  layout?: Templated<{ type: LayoutType; columns: number; preset?: string }>;
  sections: { id: string; title?: Message; description?: Message; fields: FieldSlot[] }[];
  rules?: Templated<Rule>[];
};

export type TableTemplateBody = {
  /** The column order and what is set on the columns. Left out: the usage's own order. */
  columns?: ColumnSlot[];
  features?: Templated<TableFeatureUse>[];
  rowActions?: Templated<RowAction>[];
  pageSizes?: number[];
  pageSize?: number;
  density?: "comfortable" | "compact";
  /** `field`, `-field`, or the column a parameter names. */
  defaultSort?: string | { param: string; desc?: boolean };
};

type VersionHead = {
  params?: Record<string, TemplateParam>;
  /** One line on what this version changed, shown by `ftg template upgrade`. */
  changes?: string;
};

export type FormTemplateDef = {
  format: number;
  kind: "form";
  /** kebab-case, unique in the project. */
  name: string;
  description?: string;
  /** Every version still in use, by number. A usage names the one it was written for. */
  versions: Record<number, VersionHead & { form: FormTemplateBody }>;
};

export type TableTemplateDef = {
  format: number;
  kind: "table";
  name: string;
  description?: string;
  versions: Record<number, VersionHead & { table: TableTemplateBody }>;
};

export type TemplateDef = FormTemplateDef | TableTemplateDef;

/** Changes one form makes on top of its template. They win over the template. */
export type FormOverrides = {
  layout?: Partial<FormDef["layout"]>;
  /** By section id. */
  sections?: Record<string, { title?: Message; description?: Message }>;
  /** By field name: only the keys named change. */
  fields?: Record<string, Partial<Omit<FieldView, "name">>>;
  /** Added after the template's rules. */
  rules?: Rule[];
};

/** Changes one table makes on top of its template. They win over the template. */
export type TableOverrides = {
  /** By column name: only the keys named change. */
  columns?: Record<string, Partial<Omit<ColumnView, "name">>>;
  /** By feature name: `false` takes it off, an object sets its options (and adds it when the template has none). */
  features?: Record<string, false | Record<string, unknown>>;
  /** By action id: `false` takes it off, an object changes it (a whole action adds one). */
  rowActions?: Record<string, false | Partial<RowAction>>;
  pageSizes?: number[];
  pageSize?: number;
  density?: "comfortable" | "compact";
  defaultSort?: string;
};

/** A form that uses a template: what belongs to the entity, and what it asks of the template. */
export type FormUse = {
  /** The version of the template this form was written for. */
  version: number;
  id: string;
  model: ModelDef;
  operation: OperationDef;
  /** Which field plays each part the template asks for, and the values it wants. */
  params?: Record<string, ParamValue>;
  /** The form's fields with their labels and choices. Where they go is the template's business. */
  fields: FieldView[];
  submit: { label: Message };
  overrides?: FormOverrides;
};

/** A table that uses a template. */
export type TableUse = {
  version: number;
  id: string;
  model: ModelDef;
  query: QueryDef;
  params?: Record<string, ParamValue>;
  columns: ColumnView[];
  filters: FilterView[];
  empty: { title: Message; description?: Message };
  edit?: TableDef["edit"];
  overrides?: TableOverrides;
};

/** Something wrong with a template or with how a screen uses it. `ftg validate` reports these. */
export type TemplateProblem = {
  code: string;
  severity: "error" | "warning";
  message: string;
  fix: string;
  param?: string;
  field?: string;
  expected?: string;
  got?: string;
};

/** Something the template offers that this screen does not get, and why. Not an error. */
export type LeftOut = { what: "feature" | "action" | "sort" | "field"; name: string; reason: string };

/** What `fromTemplate` remembers about a usage, for `ftg validate` and `ftg template`. */
export type TemplateRecord = {
  template: TemplateDef;
  use: FormUse | TableUse;
  problems: TemplateProblem[];
  leftOut: LeftOut[];
};

const RECORD = Symbol.for("ftg.template.record");
const ABSENT = Symbol("absent");
type Absent = typeof ABSENT;

/** The usage behind a form or table made by `fromTemplate`, or nothing for a plain schema. */
export function templateRecord(schema: unknown): TemplateRecord | undefined {
  return schema && typeof schema === "object" ? ((schema as Record<symbol, unknown>)[RECORD] as TemplateRecord | undefined) : undefined;
}

export function defineTemplate<T extends TemplateDef>(template: T): T {
  return template;
}

/** A setting for one field, reused by spreading it into field views: `{ name: "mobile", label, ...phoneField }`. */
export function defineFieldPreset<T extends Partial<Omit<FieldView, "name" | "label">>>(preset: T): T {
  return preset;
}

/** A setting for one column, reused by spreading it into column views. */
export function defineColumnPreset<T extends Partial<Omit<ColumnView, "name" | "header">>>(preset: T): T {
  return preset;
}

const list = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isRef = (value: unknown): value is ParamRef => isObject(value) && typeof value.param === "string" && Object.keys(value).length === 1;
const quote = (names: string[]) => names.map((name) => `"${name}"`).join(", ");

/** The newest version a template has. */
export function latestVersion(template: TemplateDef): number {
  const numbers = Object.keys(template.versions ?? {}).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return numbers.length > 0 ? Math.max(...numbers) : 0;
}

/** The versions of a template, oldest first. */
export function templateVersions(template: TemplateDef): number[] {
  return Object.keys(template.versions ?? {}).map(Number).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
}

type Named = { name: string; type?: FieldType; format?: string; widget?: string; cell?: string };

function fits(param: Extract<TemplateParam, { kind: "field" | "fields" }>, field: Named): { expected: string; got: string } | undefined {
  const types = list(param.type);
  if (types.length > 0 && field.type !== undefined && !types.includes(field.type)) return { expected: types.join(" or "), got: field.type };
  if (param.format && field.type !== undefined && field.format !== param.format) return { expected: `format ${param.format}`, got: field.format ? `format ${field.format}` : "no format" };
  return undefined;
}

/** The fields of a screen that a parameter would accept. */
export function candidatesFor(param: TemplateParam, fields: Named[]): string[] {
  if (param.kind === "value") return [];
  return fields.filter((field) => !fits(param, field)).map((field) => field.name);
}

/**
 * Checks what a usage gives against what the template asks for. A parameter that does not fit
 * counts as not given, so nothing is drawn from a wrong answer.
 */
function readParams(defs: Record<string, TemplateParam>, given: Record<string, ParamValue>, fields: Named[], template: string, problems: TemplateProblem[]): Record<string, ParamValue> {
  const values: Record<string, ParamValue> = {};
  const byName = new Map(fields.map((field) => [field.name, field]));
  for (const name of Object.keys(given)) {
    if (!defs[name]) {
      problems.push({ code: "TEMPLATE_PARAM_UNKNOWN", severity: "error", param: name, message: `"${name}" is not a parameter of the "${template}" template.`, fix: Object.keys(defs).length > 0 ? `Remove it, or use one of: ${Object.keys(defs).join(", ")}.` : "Remove it: this version of the template takes no parameters." });
    }
  }
  for (const [name, def] of Object.entries(defs)) {
    const value = given[name] ?? (def.kind === "value" ? def.default : undefined);
    if (value === undefined) {
      if (!def.optional) {
        const options = def.kind === "value" ? (def.choices ? ` (one of ${def.choices.join(", ")})` : ` (a ${def.type})`) : (() => { const names = candidatesFor(def, fields); return names.length > 0 ? `: ${names.join(", ")}` : ""; })();
        problems.push({ code: "TEMPLATE_PARAM_MISSING", severity: "error", param: name, message: `The "${template}" template needs "${name}"${def.description ? ` (${def.description})` : ""}, and this usage does not give it.`, fix: def.kind === "value" ? `Add params.${name}${options}.` : `Add params.${name} with the name of a field that fits${options}.` });
      }
      continue;
    }
    if (def.kind === "value") {
      if (typeof value !== def.type || (def.choices && !def.choices.includes(value as string | number))) {
        problems.push({ code: "TEMPLATE_PARAM_TYPE", severity: "error", param: name, expected: def.choices ? `one of ${def.choices.join(", ")}` : def.type, got: Array.isArray(value) ? "a list" : JSON.stringify(value), message: `params.${name} must be ${def.choices ? `one of ${def.choices.join(", ")}` : `a ${def.type}`}; it is ${JSON.stringify(value)}.`, fix: `Give params.${name} ${def.choices ? `one of ${def.choices.join(", ")}` : `a ${def.type}`}.` });
        continue;
      }
      values[name] = value;
      continue;
    }
    const names = def.kind === "field" ? [value] : value;
    if ((def.kind === "field" && typeof value !== "string") || (def.kind === "fields" && (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")))) {
      problems.push({ code: "TEMPLATE_PARAM_TYPE", severity: "error", param: name, expected: def.kind === "field" ? "the name of one field" : "a list of field names", got: JSON.stringify(value), message: `params.${name} must be ${def.kind === "field" ? "the name of one field" : "a list of field names"}; it is ${JSON.stringify(value)}.`, fix: def.kind === "field" ? `Write params.${name} as a field name in quotes.` : `Write params.${name} as a list: ["a", "b"].` });
      continue;
    }
    let good = true;
    for (const fieldName of names as string[]) {
      const field = byName.get(fieldName);
      if (!field) {
        good = false;
        problems.push({ code: "TEMPLATE_PARAM_FIELD_UNKNOWN", severity: "error", param: name, field: fieldName, message: `params.${name} names "${fieldName}", which this screen does not have.`, fix: `Use one of: ${fields.map((entry) => entry.name).join(", ") || "(the screen has no fields)"}.` });
        continue;
      }
      const wrong = fits(def, field);
      if (wrong) {
        good = false;
        const others = candidatesFor(def, fields);
        problems.push({ code: "TEMPLATE_PARAM_TYPE", severity: "error", param: name, field: fieldName, expected: wrong.expected, got: wrong.got, message: `The "${template}" template needs "${name}" to be ${wrong.expected}; "${fieldName}" is ${wrong.got}.`, fix: others.length > 0 ? `Map params.${name} to a field that fits: ${others.join(", ")}.` : `No field of this screen is ${wrong.expected}. Change the field in the model, or do not use this template here.` });
      }
    }
    if (good) values[name] = value;
  }
  return values;
}

type Fill = { defs: Record<string, TemplateParam>; values: Record<string, ParamValue>; template: string; problems: TemplateProblem[] };

/**
 * Puts the usage's answers where the template has `{ param }`. A place that needs a parameter
 * the usage did not give is left out: the nearest list entry, or else the key it sits under.
 */
function fill(value: unknown, context: Fill): unknown | Absent {
  if (Array.isArray(value)) return value.map((entry) => fill(entry, context)).filter((entry) => entry !== ABSENT);
  if (!isObject(value)) return value;
  if (isRef(value)) {
    if (!context.defs[value.param]) return ABSENT; // reported once by checkTemplate
    const given = context.values[value.param];
    return given === undefined ? ABSENT : given;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const filled = fill(entry, context);
    if (filled === ABSENT) return ABSENT;
    out[key] = filled;
  }
  return out;
}

/** The settings of a place: its keys without the ones that say what the place is. A setting that needs a missing parameter is skipped. */
function settingsOf(slot: Record<string, unknown>, context: Fill): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(slot)) {
    if (key === "param" || key === "rest" || key === "only") continue;
    const filled = fill(entry, context);
    if (filled !== ABSENT) out[key] = filled;
  }
  return out;
}

/** Later settings win, key by key; `options` are merged one level deep, so a template can add one option to a field that has others. */
function layer<T extends { options?: Record<string, unknown> }>(base: T, ...more: (Record<string, unknown> | undefined)[]): T {
  let out: Record<string, unknown> = { ...base };
  for (const settings of more) {
    if (!settings) continue;
    const options = isObject(out.options) && isObject(settings.options) ? { ...out.options, ...settings.options } : (settings.options ?? out.options);
    out = { ...out, ...settings, ...(options !== undefined ? { options } : {}) };
  }
  return out as T;
}

type Slot = Record<string, unknown> & { param?: string; rest?: boolean; only?: RestOnly };

/**
 * Deals the screen's fields out over the template's places: first the ones a parameter names,
 * then every other field goes to the first `rest` place that takes it, in the screen's own order.
 */
function deal<V extends { name: string }>(slots: Slot[], views: V[], describe: (view: V) => Named, context: Fill): { placed: V[][]; unplaced: V[] } {
  const byName = new Map(views.map((view) => [view.name, view]));
  const placed: V[][] = slots.map(() => []);
  const taken = new Set<string>();
  slots.forEach((slot, index) => {
    if (typeof slot.param !== "string") return;
    const def = context.defs[slot.param];
    if (!def || def.kind === "value") return; // reported by checkTemplate
    for (const name of list(context.values[slot.param] as string | string[] | undefined)) {
      const view = byName.get(name);
      if (!view || taken.has(name)) continue;
      taken.add(name);
      (placed[index] as V[]).push(view);
    }
  });
  const unplaced: V[] = [];
  for (const view of views) {
    if (taken.has(view.name)) continue;
    const about = describe(view);
    const index = slots.findIndex((slot) => {
      if (slot.rest !== true) return false;
      const only = slot.only;
      if (!only) return true;
      const typeOk = !only.type || (about.type !== undefined && list(only.type).includes(about.type));
      const widgetOk = !only.widget || (about.widget !== undefined && list(only.widget).includes(about.widget));
      const cellOk = !only.cell || (about.cell !== undefined && list(only.cell).includes(about.cell));
      return typeOk && widgetOk && cellOk;
    });
    if (index === -1) unplaced.push(view);
    else (placed[index] as V[]).push(view);
  }
  return { placed, unplaced };
}

function stamp<T extends object>(schema: T, record: TemplateRecord): T {
  Object.defineProperty(schema, RECORD, { value: record, enumerable: false });
  const errors = record.problems.filter((problem) => problem.severity === "error");
  if (errors.length > 0 && typeof process !== "undefined" && process.env?.NODE_ENV !== "production" && !process.env?.FTG_QUIET) {
    console.error(`[ftg] "${(record.use as { id: string }).id}" uses the "${record.template.name}" template wrongly:\n${errors.map((problem) => `  - ${problem.message} ${problem.fix}`).join("\n")}\n  Run \`ftg validate\` for the whole list.`);
  }
  return schema;
}

function versionOf<T extends TemplateDef>(template: T, use: { version: number }, kind: "form" | "table", problems: TemplateProblem[]): T["versions"][number] | undefined {
  if (template?.kind !== kind) {
    problems.push({ code: "TEMPLATE_KIND", severity: "error", message: `"${template?.name ?? "?"}" is a ${template?.kind ?? "?"} template and cannot arrange a ${kind}.`, fix: `Use a template with kind: "${kind}".` });
    return undefined;
  }
  const version = template.versions?.[use.version];
  if (!version) {
    const known = templateVersions(template);
    problems.push({ code: "TEMPLATE_VERSION_UNKNOWN", severity: "error", expected: known.join(", "), got: String(use.version), message: `This usage asks for version ${String(use.version)} of the "${template.name}" template, which has ${known.length > 0 ? `version${known.length > 1 ? "s" : ""} ${known.join(", ")}` : "no versions"}.`, fix: known.length > 0 ? `Set version to ${String(known[known.length - 1])}, or put version ${String(use.version)} back in the template file.` : "Add a version to the template file." });
  }
  return version;
}

function resolveForm(template: FormTemplateDef, use: FormUse): FormDef {
  const problems: TemplateProblem[] = [];
  const leftOut: LeftOut[] = [];
  const version = versionOf(template, use, "form", problems);
  const write = use.operation?.write?.fields ?? {};
  const describe = (view: FieldView): Named => ({ name: view.name, type: write[view.name]?.type, format: write[view.name]?.format, widget: view.widget });
  const defs = version?.params ?? {};
  const context: Fill = { defs, values: version ? readParams(defs, use.params ?? {}, use.fields.map(describe), template.name, problems) : {}, template: template.name, problems };
  const overrides = use.overrides ?? {};
  const known = new Set(use.fields.map((field) => field.name));
  for (const name of Object.keys(overrides.fields ?? {})) {
    if (!known.has(name)) problems.push({ code: "TEMPLATE_OVERRIDE_UNKNOWN", severity: "warning", field: name, message: `overrides.fields names "${name}", which this form does not have.`, fix: `Remove it, or use one of: ${[...known].join(", ")}.` });
  }

  // Without a usable version the form still shows every field, in one plain section.
  const body: FormTemplateBody = version?.form ?? { sections: [{ id: "main", fields: [{ rest: true }] }] };
  const slots: Slot[] = [];
  const owner: number[] = [];
  body.sections.forEach((section, index) => {
    for (const slot of section.fields ?? []) {
      slots.push(slot as Slot);
      owner.push(index);
    }
  });
  const { placed, unplaced } = deal(slots, use.fields, describe, context);
  const sections = body.sections.map((section, index) => {
    const fields: FieldView[] = [];
    slots.forEach((slot, at) => {
      if (owner[at] !== index) return;
      const settings = settingsOf(slot, context);
      for (const view of placed[at] as FieldView[]) fields.push(layer(view, settings, overrides.fields?.[view.name]));
    });
    const changed = overrides.sections?.[section.id];
    return { id: section.id, ...(section.title ? { title: section.title } : {}), ...(section.description ? { description: section.description } : {}), ...changed, fields };
  });
  if (unplaced.length > 0 && sections.length > 0) {
    // A form never loses a field: what the template has no place for goes at the end.
    const last = sections[sections.length - 1] as { fields: FieldView[] };
    for (const view of unplaced) {
      last.fields.push(layer(view, overrides.fields?.[view.name]));
      leftOut.push({ what: "field", name: view.name, reason: "the template has no place for it, so it is at the end of the last section" });
    }
  }
  for (const id of Object.keys(overrides.sections ?? {})) {
    if (!body.sections.some((section) => section.id === id)) problems.push({ code: "TEMPLATE_OVERRIDE_UNKNOWN", severity: "warning", message: `overrides.sections names "${id}", which the template does not have.`, fix: `Remove it, or use one of: ${body.sections.map((section) => section.id).join(", ")}.` });
  }

  const layout = fill(body.layout ?? {}, context);
  const rules = fill(body.rules ?? [], context) as Rule[];
  const form: FormDef = {
    format: SCHEMA_FORMAT,
    id: use.id,
    model: use.model,
    operation: use.operation,
    layout: { type: "grid", columns: 1, ...(layout === ABSENT ? {} : (layout as Partial<FormDef["layout"]>)), ...overrides.layout },
    sections: sections.filter((section) => section.fields.length > 0),
    rules: [...rules, ...(overrides.rules ?? [])],
    submit: use.submit,
    template: { name: template?.name ?? "?", version: use.version },
  };
  return stamp(form, { template, use, problems, leftOut });
}

function resolveTable(template: TableTemplateDef, use: TableUse): TableDef {
  const problems: TemplateProblem[] = [];
  const leftOut: LeftOut[] = [];
  const version = versionOf(template, use, "table", problems);
  const fields = use.model?.fields ?? {};
  const fieldOf = (column: ColumnView): FieldDef | undefined => fields[(column.path ?? column.name).split(".")[0] as string] ?? fields[column.name];
  const describe = (column: ColumnView): Named => ({ name: column.name, type: fieldOf(column)?.type, format: fieldOf(column)?.format, cell: column.cell });
  const defs = version?.params ?? {};
  const context: Fill = { defs, values: version ? readParams(defs, use.params ?? {}, use.columns.map(describe), template.name, problems) : {}, template: template.name, problems };
  const overrides = use.overrides ?? {};
  const body: TableTemplateBody = version?.table ?? {};
  const known = new Set(use.columns.map((column) => column.name));
  for (const name of Object.keys(overrides.columns ?? {})) {
    if (!known.has(name)) problems.push({ code: "TEMPLATE_OVERRIDE_UNKNOWN", severity: "warning", field: name, message: `overrides.columns names "${name}", which this table does not have.`, fix: `Remove it, or use one of: ${[...known].join(", ")}.` });
  }

  const slots = (body.columns ?? [{ rest: true }]) as Slot[];
  const { placed, unplaced } = deal(slots, use.columns, describe, context);
  const columns: ColumnView[] = [];
  slots.forEach((slot, at) => {
    const settings = settingsOf(slot, context);
    for (const column of placed[at] as ColumnView[]) columns.push(layer(column, settings, overrides.columns?.[column.name]));
  });
  // A column the template has no place for stays available in the view menu.
  for (const column of unplaced) columns.push(layer(column, { hidden: true }, overrides.columns?.[column.name]));

  let features = fill(body.features ?? [], context) as TableFeatureUse[];
  features = features.filter((feature) => {
    const available = tableFeatureMetaByName[feature.name]?.available?.(use.query, { model: use.model }) ?? true;
    const reason = available !== true ? available : (feature.name === "row-edit" || feature.name === "batch-edit") && !use.edit ? "this table has no `edit` block" : undefined;
    if (reason) leftOut.push({ what: "feature", name: feature.name, reason });
    return !reason;
  });
  for (const [name, change] of Object.entries(overrides.features ?? {})) {
    const at = features.findIndex((feature) => feature.name === name);
    if (change === false) {
      if (at !== -1) features.splice(at, 1);
      continue;
    }
    const options = { ...(at !== -1 ? features[at]?.options : undefined), ...change };
    const next: TableFeatureUse = Object.keys(options).length > 0 ? { name, options } : { name };
    if (at !== -1) features[at] = next;
    else features.push(next);
  }

  let rowActions = fill(body.rowActions ?? [], context) as RowAction[];
  rowActions = rowActions.filter((action) => {
    if (action.kind !== "delete" || use.query?.remove) return true;
    leftOut.push({ what: "action", name: action.id, reason: "the API has no DELETE endpoint for this entity" });
    return false;
  });
  for (const [id, change] of Object.entries(overrides.rowActions ?? {})) {
    const at = rowActions.findIndex((action) => action.id === id);
    if (change === false) {
      if (at !== -1) rowActions.splice(at, 1);
    } else if (at !== -1) {
      rowActions[at] = { ...(rowActions[at] as RowAction), ...change, id };
    } else if (change.kind && change.label) {
      rowActions.push({ ...(change as RowAction), id });
    } else {
      problems.push({ code: "TEMPLATE_OVERRIDE_UNKNOWN", severity: "warning", message: `overrides.rowActions names "${id}", which the template does not have, and what is given is not a whole action.`, fix: "To add an action give at least `kind` and `label`; to change one use the id the template gives it." });
    }
  }

  let defaultSort: string | undefined = overrides.defaultSort;
  if (defaultSort === undefined && body.defaultSort !== undefined) {
    if (typeof body.defaultSort === "string") defaultSort = body.defaultSort;
    else {
      const column = context.values[body.defaultSort.param];
      if (typeof column === "string") defaultSort = `${body.defaultSort.desc ? "-" : ""}${column}`;
    }
    const sortField = defaultSort?.replace(/^-/, "");
    if (sortField && use.query?.pagination?.style !== "none" && !use.query?.sort?.fields?.[sortField]) {
      leftOut.push({ what: "sort", name: sortField, reason: "the API does not sort by it" });
      defaultSort = undefined;
    }
  }

  const table: TableDef = {
    format: SCHEMA_FORMAT,
    id: use.id,
    model: use.model,
    query: use.query,
    columns,
    filters: use.filters,
    rowActions,
    features,
    pageSizes: overrides.pageSizes ?? body.pageSizes ?? [10, 20, 50, 100],
    pageSize: overrides.pageSize ?? body.pageSize ?? 20,
    ...(defaultSort ? { defaultSort } : {}),
    density: overrides.density ?? body.density ?? "comfortable",
    empty: use.empty,
    ...(use.edit ? { edit: use.edit } : {}),
    template: { name: template?.name ?? "?", version: use.version },
  };
  return stamp(table, { template, use, problems, leftOut });
}

/**
 * Makes a form or a table from a template and what one screen brings to it. Never throws: a
 * usage that does not fit still gives a schema that draws, and says what is wrong in the
 * console while developing and through `ftg validate`.
 */
export function fromTemplate(template: FormTemplateDef, use: FormUse): FormDef;
export function fromTemplate(template: TableTemplateDef, use: TableUse): TableDef;
export function fromTemplate(template: TemplateDef, use: FormUse | TableUse): FormDef | TableDef {
  return "query" in use ? resolveTable(template as TableTemplateDef, use) : resolveForm(template as FormTemplateDef, use);
}

/** Every `{ param }` in a piece of template content, with whether it sits where a field is placed. */
function references(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const entry of value) references(entry, out);
  else if (isObject(value)) {
    if (typeof value.param === "string") out.push(value.param);
    for (const [key, entry] of Object.entries(value)) if (key !== "param") references(entry, out);
  }
  return out;
}

/** Checks a template file by itself: its shape, and that every parameter it uses is one it declares. */
export function checkTemplate(template: TemplateDef): TemplateProblem[] {
  const problems: TemplateProblem[] = [];
  const bad = (code: string, message: string, fix: string, extra: Partial<TemplateProblem> = {}) => problems.push({ code, severity: "error", message, fix, ...extra });
  const warn = (code: string, message: string, fix: string, extra: Partial<TemplateProblem> = {}) => problems.push({ code, severity: "warning", message, fix, ...extra });
  if (!isObject(template) || (template.kind !== "form" && template.kind !== "table")) {
    bad("TEMPLATE_INVALID", 'A template needs kind: "form" or kind: "table".', "Write it with defineTemplate({ format: 1, kind, name, versions }).");
    return problems;
  }
  if (typeof template.name !== "string" || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(template.name)) bad("TEMPLATE_INVALID", `The template's name must be kebab-case; it is ${JSON.stringify(template.name)}.`, 'Use lower-case words with dashes: "crud-list".');
  const numbers = templateVersions(template);
  if (numbers.length === 0 || Object.keys(template.versions ?? {}).length !== numbers.length) {
    bad("TEMPLATE_INVALID", `The "${template.name}" template needs \`versions\` keyed by whole numbers from 1.`, "Write versions: { 1: { … } }.");
    return problems;
  }
  for (const number of numbers) {
    const version = template.versions[number] as VersionHead & { form?: FormTemplateBody; table?: TableTemplateBody };
    const at = `version ${String(number)}`;
    const defs = version.params ?? {};
    const body = template.kind === "form" ? version.form : version.table;
    if (!isObject(body)) {
      bad("TEMPLATE_INVALID", `${at} of "${template.name}" has no \`${template.kind}\` block.`, `Add ${template.kind}: { … } to it.`);
      continue;
    }
    for (const [name, def] of Object.entries(defs)) {
      if (!isObject(def) || !["field", "fields", "value"].includes(def.kind)) bad("TEMPLATE_INVALID", `Parameter "${name}" (${at}) needs kind: "field", "fields" or "value".`, 'Write it as { kind: "field" }.', { param: name });
      else if (def.kind === "value" && !["string", "number", "boolean"].includes(def.type)) bad("TEMPLATE_INVALID", `Value parameter "${name}" (${at}) needs type: "string", "number" or "boolean".`, 'Add type: "string".', { param: name });
    }
    const slots = (template.kind === "form" ? (version.form?.sections ?? []).flatMap((section) => section.fields ?? []) : (version.table?.columns ?? [])) as Slot[];
    const used = new Set(references(body));
    const placedOnce = new Set<string>();
    for (const slot of slots) {
      if (typeof slot.param !== "string") {
        if (slot.rest !== true) bad("TEMPLATE_INVALID", `A place in ${at} of "${template.name}" has neither \`param\` nor \`rest: true\`.`, 'Write { param: "name" } for a field a usage names, or { rest: true } for the others.');
        continue;
      }
      const def = defs[slot.param];
      if (def && def.kind === "value") bad("TEMPLATE_SLOT_NOT_A_FIELD", `"${slot.param}" is placed like a field (${at}), but it is a value parameter.`, `Make it kind: "field", or use { param: "${slot.param}" } only where a value goes.`, { param: slot.param });
      if (placedOnce.has(slot.param)) bad("TEMPLATE_SLOT_DUPLICATE", `"${slot.param}" is placed twice (${at}); a field can be in one place.`, "Remove one of the two places.", { param: slot.param });
      placedOnce.add(slot.param);
    }
    for (const name of used) {
      if (!defs[name]) bad("TEMPLATE_PARAM_UNDEFINED", `${at} of "${template.name}" uses { param: "${name}" }, which it does not declare.`, `Add ${name} to params, or remove the reference. Declared: ${Object.keys(defs).join(", ") || "none"}.`, { param: name });
    }
    for (const name of Object.keys(defs)) {
      if (!used.has(name)) warn("TEMPLATE_PARAM_UNUSED", `Parameter "${name}" (${at} of "${template.name}") is declared and never used.`, "Use it or remove it, so usages are not asked for something that changes nothing.", { param: name });
    }
    const open = slots.filter((slot) => slot.rest === true && !slot.only);
    if (open.length > 1) warn("TEMPLATE_REST_UNREACHABLE", `${at} of "${template.name}" has ${String(open.length)} places that take every remaining field; only the first ever gets any.`, 'Give the others an `only` (for example only: { type: "date" }), or remove them.');
    if (template.kind === "form") {
      const sections = version.form?.sections ?? [];
      if (sections.length === 0) bad("TEMPLATE_INVALID", `${at} of "${template.name}" has no sections.`, 'Add at least sections: [{ id: "main", fields: [{ rest: true }] }].');
      const ids = sections.map((section) => section.id);
      const twice = ids.filter((id, index) => ids.indexOf(id) !== index);
      if (twice.length > 0) bad("TEMPLATE_INVALID", `Section id ${quote([...new Set(twice)])} is used twice (${at} of "${template.name}").`, "Give every section its own id.");
      if (open.length === 0) warn("TEMPLATE_NO_REST", `${at} of "${template.name}" has no place for the fields no parameter names; they go at the end of the last section.`, "Add { rest: true } where they belong.");
    }
  }
  return problems;
}
