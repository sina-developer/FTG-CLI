import { widgetMetaByName } from "../widgets/metas";
import { applyToForm, builtinTransforms, type TransformRegistry } from "./transforms";
import type { FieldView, OperationDef } from "./types";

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
): Record<string, unknown> {
  const prefill = record ? applyToForm(operation.toForm, record, transforms) : {};
  const values: Record<string, unknown> = {};
  for (const view of views) {
    const empty = widgetMetaByName[view.widget]?.empty ?? "";
    const value = prefill[view.name];
    // Inputs stay controlled: a missing or null value shows as the widget's empty value.
    // A list starts as a list of its own: two forms never share one array.
    values[view.name] = value === undefined || value === null ? (Array.isArray(empty) ? [...empty] : empty) : value;
  }
  return values;
}
