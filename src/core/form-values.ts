import { widgetMetaByName } from "../widgets/metas";
import { applyToForm, builtinTransforms, type TransformRegistry } from "./transforms";
import type { FieldView, OperationDef } from "./types";

/** A widget's empty value as a value of its own: two fields never share one list or one map. */
export function freshEmpty<T>(empty: T): T {
  if (Array.isArray(empty)) return [...empty] as T;
  if (empty !== null && typeof empty === "object") return { ...empty };
  return empty;
}

/**
 * The values a form starts with: each field's empty value, or the record mapped through the
 * operation's `toForm` when editing. Shared by the engine and the test generator, so a generated
 * test expects exactly what the form produces.
 */
export function initialValues(
  views: FieldView[],
  operation: OperationDef,
  record?: Record<string, unknown>,
  transforms: TransformRegistry = builtinTransforms,
  /** The widget metas in use. A project passes its own view of them (`metasFor`). */
  metas: Record<string, { empty: unknown } | undefined> = widgetMetaByName,
): Record<string, unknown> {
  const prefill = record ? applyToForm(operation.toForm, record, transforms) : {};
  const values: Record<string, unknown> = {};
  for (const view of views) {
    const empty = metas[view.widget]?.empty ?? "";
    const value = prefill[view.name];
    // Inputs stay controlled: a missing or null value shows as the widget's empty value.
    // A list starts as a list of its own: two forms never share one array.
    values[view.name] = value === undefined || value === null ? freshEmpty(empty) : value;
  }
  return values;
}
