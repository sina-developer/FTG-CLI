import type { FieldDef, FieldView, FormDef, LineColumnView, OperationDef, SectionView } from "../../core/types";
import { PACKAGE_NAME, SCHEMA_FORMAT } from "../../core/version";
import { pickWidget, type ResourceIR } from "../openapi/ir";
import { camel, humanize, kebab, pascal } from "../util/paths";
import { printTs, raw } from "../util/print-ts";
import { arrange, type LayoutPreset } from "./layouts";

/** `create`, `update`, `patch` for the CRUD operations; the operationId for anything else (actions). */
export function formSlug(operationId: string, operation: OperationDef): string {
  if (operation.kind === "create" && !operation.path.includes("{")) return "create";
  if (operation.kind === "update" || operation.kind === "patch") return operation.kind;
  return operationId;
}

export type FormView = {
  slug: string;
  id: string;
  /** The feature folder that owns this form (kebab-case). */
  feature: string;
  /** Export name of the schema, e.g. `createUserForm`. */
  exportName: string;
  /** Export name of the feature's api definition, e.g. `createUserApi`. */
  apiExport: string;
  /** Name of the thin React component, e.g. `CreateUserForm`. */
  componentName: string;
  /** File name of the component without extension, e.g. `create-user-form`. */
  componentFile: string;
  layout: FormDef["layout"];
  sections: SectionView[];
  submit: FormDef["submit"];
  /** Message keys this form needs, with their default text. */
  messages: Record<string, string>;
};

/** The values of an enum, or of a list of one. */
/**
 * The data source that offers the records a field points at. One rule for every field and filter:
 * the name without its `Id` or `Ids`, then `.options`. `categoryId` and `categoryIds` both load
 * `category.options`, so one loader per entity serves every form and table that needs it.
 */
export const dataSourceName = (field: string): string => `${field.replace(/Ids?$/, "")}.options`;

const enumValues = (field: FieldDef): string[] | undefined => (field.type === "enum" ? field.values : field.type === "array" && field.items?.type === "enum" ? field.items.values : undefined);

const QUANTITY = /^(quantity|qty|count|units|hours)$/i;
const UNIT_PRICE = /^(unit_?price|price|rate|unit_?cost|cost)$/i;
const LINE_AMOUNT = /^(amount|total|line_?total|sub_?total)$/i;
const isNumber = (field: FieldDef | undefined) => field?.type === "integer" || field?.type === "number";

/**
 * The columns of a list of lines: one per field of a line, with the widget each would get in a
 * form. A quantity and a unit price get a line total worked out from them, and a grand total under it.
 */
export function lineColumns(resource: string, name: string, fields: Record<string, FieldDef>, say: (key: string, text: string) => void, prefer?: Record<string, string>, /** Titles and enum labels the spec gives the fields. */ hints: Record<string, { title?: string; enumLabels?: Record<string, string> }> = {}): LineColumnView[] {
  const columns: LineColumnView[] = Object.entries(fields).map(([sub, field]) => {
    const widget = pickWidget(field, sub, undefined, prefer);
    const key = `${resource}.field.${name}.${sub}`;
    const label = hints[sub]?.title ?? humanize(sub.replace(/Id$/, "") || sub);
    const column: LineColumnView = { name: sub, widget: widget.name, label: { key, default: label } };
    if (widget.hidden) return column;
    say(key, label);
    const values = enumValues(field);
    if (values) {
      column.choices = values.map((value) => {
        const choiceKey = `${resource}.enum.${name}.${sub}.${value}`;
        const text = hints[sub]?.enumLabels?.[value] ?? humanize(value);
        say(choiceKey, text);
        return { value, label: { key: choiceKey, default: text } };
      });
    }
    if (field.relation) column.dataSource = dataSourceName(sub);
    // A list inside a line is described the same way, one level down.
    if (field.type === "array" && field.items?.type === "object" && (widget.name === "repeater" || widget.name === "line-items")) {
      column.columns = lineColumns(resource, `${name}.${sub}`, field.items.fields ?? {}, say, prefer, (hints[sub] as { inner?: typeof hints } | undefined)?.inner);
    }
    const options = widget.options?.(sub, field);
    if (options) column.options = options;
    return column;
  });
  const quantity = Object.keys(fields).find((sub) => QUANTITY.test(sub) && isNumber(fields[sub]));
  const price = Object.keys(fields).find((sub) => UNIT_PRICE.test(sub) && isNumber(fields[sub]));
  if (quantity && price) {
    const compute = { kind: "product" as const, of: [quantity, price] };
    const amount = columns.find((column) => LINE_AMOUNT.test(column.name) && isNumber(fields[column.name]));
    if (amount) {
      // The API takes the line total: it is worked out here and sent, not typed.
      amount.compute = compute;
      amount.aggregate = "sum";
    } else {
      const key = `${resource}.field.${name}.lineTotal`;
      say(key, "Total");
      columns.push({ name: "lineTotal", widget: "number", label: { key, default: "Total" }, compute, aggregate: "sum" });
    }
  }
  return columns;
}

/** The default View of one operation: widgets by rule, labels from the spec, arranged by the preset. */
export function buildFormView(ir: ResourceIR, operationId: string, preset: LayoutPreset, feature: string = kebab(operationId)): FormView {
  const operation = ir.operations[operationId];
  if (!operation) throw new Error(`No operation ${operationId} in ${ir.resource}`);
  const slug = formSlug(operationId, operation);
  const id = `${ir.resource}.${slug}`;
  const messages: Record<string, string> = {};
  const hints = ir.hints[operationId] ?? {};

  const views: FieldView[] = Object.entries(operation.write.fields).map(([name, field]) => {
    const widget = pickWidget(field, name, undefined, ir.defaultWidgets);
    const labelKey = `${ir.resource}.field.${name}`;
    const label = hints[name]?.title ?? humanize(name);
    const view: FieldView = { name, widget: widget.name, label: { key: labelKey, default: label } };
    if (widget.hidden) return view;
    messages[labelKey] = label;

    const values = enumValues(field);
    if (values) {
      view.choices = values.map((value) => {
        const key = `${ir.resource}.enum.${name}.${value}`;
        const text = hints[name]?.enumLabels?.[value] ?? humanize(value);
        messages[key] = text;
        return { value, label: { key, default: text } };
      });
    }
    // Options of a relation come from a data source the project registers by this name.
    if (field.relation) view.dataSource = dataSourceName(name);
    // A list of objects is described field by field, whether it is drawn as a grid or as cards.
    if (field.type === "array" && field.items?.type === "object" && (widget.name === "line-items" || widget.name === "repeater")) {
      view.columns = lineColumns(
        ir.resource,
        name,
        field.items.fields ?? {},
        (key, text) => {
          messages[key] = text;
        },
        ir.defaultWidgets,
        hints[name]?.inner,
      );
    }
    // An object with fields of its own is described the same way: one view per field of it.
    if (field.type === "object" && widget.name === "group") {
      view.columns = lineColumns(
        ir.resource,
        name,
        field.fields ?? {},
        (key, text) => {
          messages[key] = text;
        },
        ir.defaultWidgets,
        hints[name]?.inner,
      );
    }
    const options = widget.options?.(name, field);
    if (options) view.options = options;
    // The spec says whose value decides this field's choices (`x-depends-on`).
    const parents = (hints[name]?.dependsOn ?? []).filter((parent) => parent !== name && parent in operation.write.fields);
    if (parents.length > 0) view.dependsOn = parents;
    return view;
  });

  const arranged = arrange(views, operation.write.fields, preset, id);
  Object.assign(messages, arranged.messages);

  // A feature already called `user-form` does not become `userFormForm`.
  const base = feature.replace(/-form$/, "") || feature;
  const noun = humanize(kebab(ir.resource)).toLowerCase();
  const submitText = operation.kind === "create" ? (slug === "create" ? `Create ${noun}` : humanize(operationId)) : "Save changes";
  const submitKey = `${id}.submit`;
  messages[submitKey] = submitText;

  return {
    slug,
    id,
    feature,
    exportName: `${camel(base)}Form`,
    apiExport: `${camel(base)}Api`,
    componentName: `${pascal(base)}Form`,
    componentFile: `${base}-form`,
    layout: { type: preset.layout, columns: preset.columns, preset: preset.name },
    sections: arranged.sections,
    submit: { label: { key: submitKey, default: submitText } },
    messages,
  };
}

export const modelExport = (ir: ResourceIR) => `${camel(ir.resource)}Model`;

/** The entity schema: one object, fields only. */
export function modelGenFile(ir: ResourceIR, specSource: string): string {
  return `// Generated by ftg from ${specSource}${ir.model.schema ? ` (schema ${ir.model.schema})` : ""}.
// Do not edit: this file is rewritten on every generation. Put changes in ${kebab(ir.resource)}.model.ts.
import { defineModel } from "${PACKAGE_NAME}";

export const ${modelExport(ir)}Gen = defineModel(${printTs(ir.model)});
`;
}

export function modelFile(ir: ResourceIR): string {
  const file = kebab(ir.resource);
  const base = `${modelExport(ir)}Gen`;
  return `import { extendModel } from "${PACKAGE_NAME}";
import { ${base} } from "./${file}.model.gen";

/**
 * The ${ir.tag} model: the generated schema plus your overrides. This file is yours; ftg creates
 * it once and never rewrites it. Overrides are per field, only the keys you name change:
 *
 *   fields: { phone: { maxLength: 15 } }
 */
export const ${modelExport(ir)} = extendModel(${base}, {});
`;
}

/** Public exports of an entity. Created once; later exports are yours to add. */
export function entityIndexFile(ir: ResourceIR): string {
  return `export { ${modelExport(ir)} } from "./model/${kebab(ir.resource)}.model";
`;
}

/** The API contract of one operation: endpoint, request body and transforms. Lives in the feature. */
export function apiGenFile(ir: ResourceIR, operationId: string, view: FormView, specSource: string): string {
  return `// Generated by ftg from ${specSource} (${operationId}).
// Do not edit: this file is rewritten on every generation. Put changes in ${view.feature}.api.ts.
import { defineOperation } from "${PACKAGE_NAME}";

export const ${view.apiExport}Gen = defineOperation(${printTs(ir.operations[operationId])});
`;
}

export function apiFile(view: FormView): string {
  const base = `${view.apiExport}Gen`;
  return `import { extendOperation } from "${PACKAGE_NAME}";
import { ${base} } from "./${view.feature}.api.gen";

/**
 * The API side of the ${view.feature} form: the generated contract plus your overrides. This file is
 * yours; ftg creates it once and never rewrites it. Only the keys you name change:
 *
 *   fields: { phone: { maxLength: 15 } },   // request field constraints
 *   toWrite: [...],                         // form values → request body
 */
export const ${view.apiExport} = extendOperation(${base}, {});
`;
}

/** `modelImport` is the import specifier of the entity's model file as written in the form file. */
export function formFile(ir: ResourceIR, operationId: string, view: FormView, modelImport: string): string {
  const model = modelExport(ir);
  const form = {
    format: SCHEMA_FORMAT,
    id: view.id,
    model: raw(model),
    operation: raw(view.apiExport),
    layout: view.layout,
    sections: view.sections,
    rules: [],
    submit: view.submit,
  };
  return `import { defineForm } from "${PACKAGE_NAME}";
import { ${model} } from "${modelImport}";
import { ${view.apiExport} } from "../api/${view.feature}.api";

/**
 * View and Behavior of the "${operationId}" form. Generated once as a starting point and yours to
 * edit: change widgets, order, spans, sections and rules here. Regenerating asks before replacing your edits.
 */
export const ${view.exportName} = defineForm(${printTs(form)});
`;
}

/** The feature's component: a thin wrapper, so routes render a feature and not the engine. Created once. */
export function formUiFile(view: FormView): string {
  return `"use client";

import { FtgForm, type FtgFormProps } from "${PACKAGE_NAME}/form";
import { ${view.exportName} } from "../model/${view.feature}.form";

/**
 * The ${view.feature} form. Fields, layout and rules live in ../model/${view.feature}.form.ts;
 * this component is yours for anything around the form (headings, slots, success handling).
 */
export function ${view.componentName}(props: Omit<FtgFormProps, "form">) {
  return <FtgForm form={${view.exportName}} {...props} />;
}
`;
}

/** Public exports of a feature. Created once. */
export function featureIndexFile(view: FormView): string {
  return `export { ${view.componentName} } from "./ui/${view.componentFile}";
export { ${view.exportName} } from "./model/${view.feature}.form";
`;
}
