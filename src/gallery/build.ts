import type { FieldDef, FieldView, LineColumnView, OperationDef, TransformStep } from "../core/types";
import { SCHEMA_FORMAT } from "../core/version";
import type { Option, OptionLoader, WidgetMeta } from "../widgets/types";
import type { GalleryField, GalleryStory } from "./stories";

type Metas = Record<string, WidgetMeta | undefined>;

/** Everything the engine needs to run one example the way it runs a generated form. */
export type BuiltStory = {
  views: FieldView[];
  operation: OperationDef;
  /** The record the example's sample values make up, in the read shape. */
  record: Record<string, unknown>;
  dataSources: Record<string, OptionLoader>;
};

const sourceName = (story: GalleryStory, field: GalleryField) => `ftg.gallery.${story.id}.${field.name}`;

export function storyView(story: GalleryStory, entry: GalleryField): FieldView {
  const loads = Boolean(entry.options || entry.optionsBy);
  return {
    name: entry.name,
    widget: entry.widget ?? story.widget,
    label: { key: `example.field.${entry.name}`, default: entry.label },
    ...(loads ? { dataSource: sourceName(story, entry) } : {}),
    ...(entry.optionsBy ? { dependsOn: [entry.optionsBy.field] } : {}),
    ...(entry.choices ? { choices: entry.choices.map((choice) => ({ value: choice.value, label: { key: `example.enum.${entry.name}.${choice.value}`, default: choice.label } })) } : {}),
    ...entry.view,
  };
}

const emptyStep = (name: string, field: FieldDef): TransformStep[] =>
  field.type === "boolean" ? [] : [{ kind: "emptyToNull", field: name, ...(field.nullable ? { nullable: true } : {}), ...(field.required ? { required: true } : {}) }];

/**
 * The steps between a record, the form and the request for one field: the same ones the
 * generator writes into a feature's api file, so an example sends what a generated form sends.
 */
function steps(name: string, field: FieldDef, view: FieldView, metas: Metas): { toForm: TransformStep[]; toWrite: TransformStep[] } {
  const extra = metas[view.widget]?.transforms?.(name, field) ?? {};
  const toForm: TransformStep[] = field.relation
    ? [{ kind: field.relation.many ? "nestedIds" : "nestedId", field: name, from: field.relation.readField, idKey: field.relation.idKey }]
    : [{ kind: "copy", field: name }];
  toForm.push(...(extra.toForm ?? []));
  const toWrite: TransformStep[] = [...(extra.toWrite ?? [])];

  if (field.type === "array" && field.items?.type === "object") {
    const lineToForm: TransformStep[] = [];
    const lineToWrite: TransformStep[] = [];
    const columns = new Map<string, LineColumnView>((view.columns ?? []).map((column) => [column.name, column]));
    for (const [sub, subField] of Object.entries(field.items.fields ?? {})) {
      const subExtra = metas[columns.get(sub)?.widget ?? "text"]?.transforms?.(sub, subField) ?? {};
      lineToForm.push({ kind: "copy", field: sub }, ...(subExtra.toForm ?? []));
      lineToWrite.push(...(subExtra.toWrite ?? []), ...emptyStep(sub, subField));
    }
    toForm.push({ kind: "items", field: name, steps: lineToForm });
    toWrite.push({ kind: "items", field: name, steps: lineToWrite });
  }
  // An object drawn field by field: the same steps for each of its fields.
  if (field.type === "object" && view.widget === "group") {
    const innerToForm: TransformStep[] = [];
    const innerToWrite: TransformStep[] = [];
    const columns = new Map<string, LineColumnView>((view.columns ?? []).map((column) => [column.name, column]));
    for (const [sub, subField] of Object.entries(field.fields ?? {})) {
      const subExtra = metas[columns.get(sub)?.widget ?? "text"]?.transforms?.(sub, subField) ?? {};
      innerToForm.push({ kind: "copy", field: sub }, ...(subExtra.toForm ?? []));
      innerToWrite.push(...(subExtra.toWrite ?? []), ...emptyStep(sub, subField));
    }
    toForm.push({ kind: "fields", field: name, steps: innerToForm });
    toWrite.push({ kind: "fields", field: name, steps: innerToWrite, ...(field.nullable ? { nullable: true } : {}), ...(field.required ? { required: true } : {}) });
  }
  toWrite.push(...emptyStep(name, field));
  return { toForm, toWrite };
}

export function buildStory(story: GalleryStory, metas: Metas): BuiltStory {
  const views = story.fields.map((entry) => storyView(story, entry));
  const toForm: TransformStep[] = [];
  const toWrite: TransformStep[] = [];
  const record: Record<string, unknown> = {};
  const dataSources: Record<string, OptionLoader> = {};

  story.fields.forEach((entry, index) => {
    const view = views[index] as FieldView;
    const built = steps(entry.name, entry.field, view, metas);
    toForm.push(...built.toForm);
    toWrite.push(...built.toWrite);
    if (entry.sample !== undefined) record[entry.field.relation?.readField ?? entry.name] = entry.sample;
    const lists = entry.optionsBy;
    if (lists) dataSources[sourceName(story, entry)] = ({ values }): Option[] => lists.lists[String(values[lists.field] ?? "")] ?? [];
    else if (entry.options) dataSources[sourceName(story, entry)] = () => entry.options ?? [];
  });

  return {
    views,
    record,
    dataSources,
    operation: {
      format: SCHEMA_FORMAT,
      id: "exampleOperation",
      api: "example",
      entity: "example",
      kind: "update",
      method: "PUT",
      path: "/examples/{id}",
      write: { fields: Object.fromEntries(story.fields.map((entry) => [entry.name, entry.field])) },
      toForm,
      toWrite,
    },
  };
}

const bare = /^[A-Za-z_$][\w$]*$/;

/** A value printed the way a schema file is written: keys without quotes, short things on one line. */
export function printCode(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);
  const inner = "  ".repeat(indent + 1);
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  const entries = Array.isArray(value) ? value.map((entry) => printCode(entry, indent + 1)) : Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => `${bare.test(key) ? key : JSON.stringify(key)}: ${printCode(entry, indent + 1)}`);
  if (entries.length === 0) return Array.isArray(value) ? "[]" : "{}";
  const flat = Array.isArray(value) ? `[${entries.join(", ")}]` : `{ ${entries.join(", ")} }`;
  if (!flat.includes("\n") && flat.length + pad.length <= 88) return flat;
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return `${open}\n${entries.map((entry) => `${inner}${entry},`).join("\n")}\n${pad}${close}`;
}
