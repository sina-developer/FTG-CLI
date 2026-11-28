import type { QueryDef, QueryOverrides, TableDef } from "./table-types";
import type { Conventions, FieldDef, FormDef, FtgConfig, ModelDef, ModelOverrides, OperationDef, OperationOverrides, OptionsDef } from "./types";

/** Identity helpers: they exist for type checking and so schemas read the same everywhere. */
export function defineModel(model: ModelDef): ModelDef {
  return model;
}

export function defineOperation(operation: OperationDef): OperationDef {
  return operation;
}

export function defineForm(form: FormDef): FormDef {
  return form;
}

export function defineQuery(query: QueryDef): QueryDef {
  return query;
}

export function defineTable(table: TableDef): TableDef {
  return table;
}

export function defineOptions(options: OptionsDef): OptionsDef {
  return options;
}

export function defineConfig(config: FtgConfig): FtgConfig {
  return config;
}

export function defineConventions(conventions: Conventions): Conventions {
  return conventions;
}

function mergeFields(
  base: Record<string, FieldDef>,
  overrides: Record<string, Partial<FieldDef>> | undefined,
): Record<string, FieldDef> {
  if (!overrides) return base;
  const out: Record<string, FieldDef> = { ...base };
  for (const [name, patch] of Object.entries(overrides)) {
    // An override may add a field the spec does not have yet; it then needs a full definition.
    out[name] = { ...(out[name] ?? { type: "string", required: false }), ...patch } as FieldDef;
  }
  return out;
}

/**
 * Applies hand overrides to a generated model without touching the generated file.
 * Overrides are per field: only the keys you name change.
 */
export function extendModel(base: ModelDef, overrides: ModelOverrides = {}): ModelDef {
  return { ...base, fields: mergeFields(base.fields, overrides.fields) };
}

/** Applies hand overrides to a generated operation: request field constraints and transforms. */
export function extendOperation(base: OperationDef, overrides: OperationOverrides = {}): OperationDef {
  return {
    ...base,
    write: { ...base.write, fields: mergeFields(base.write.fields, overrides.fields) },
    toForm: overrides.toForm ?? base.toForm,
    toWrite: overrides.toWrite ?? base.toWrite,
    ...(overrides.partial !== undefined ? { partial: overrides.partial } : {}),
    ...(overrides.alwaysSend !== undefined ? { alwaysSend: overrides.alwaysSend } : {}),
    ...(overrides.ignoresUnauthorizedFields !== undefined ? { ignoresUnauthorizedFields: overrides.ignoresUnauthorizedFields } : {}),
  };
}

/** Applies hand overrides to a generated list query: paging, sorting, filters, where the rows are. */
export function extendQuery(base: QueryDef, overrides: QueryOverrides = {}): QueryDef {
  const { filters, ...rest } = overrides;
  const merged = { ...base.filters };
  for (const [name, patch] of Object.entries(filters ?? {})) {
    merged[name] = { ...(merged[name] ?? { type: "string", required: false }), ...patch } as QueryDef["filters"][string];
  }
  return { ...base, ...rest, filters: merged };
}
