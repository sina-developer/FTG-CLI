import { applyToWrite, type TransformRegistry } from "../core/transforms";
import type { FieldDef, OperationDef, Rule, ValidationErrorConvention } from "../core/types";
import { errorKeys, shapeToZod } from "../core/zod";
import { fieldState, isEmpty } from "./rules";

export const defaultValidationErrors: ValidationErrorConvention = {
  status: [400, 422],
  errorsPath: "errors",
  fieldKey: "field",
  messageKey: "message",
  codeKey: "code",
  messagePath: "message",
};

/** Throw this from a custom `onSubmit` to hand the engine an API error response. */
export class FtgSubmitError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, data: unknown) {
    super(`Request failed with status ${status}`);
    this.name = "FtgSubmitError";
    this.status = status;
    this.data = data;
  }
}

export type FieldErrors = Record<string, { type: string; message: string }>;
/** Errors inside list fields: per field, per line, per field of the line. */
export type NestedErrors = Record<string, (FieldErrors | undefined)[]>;

/**
 * form values → write payload, validated by the Model. Used as the react-hook-form resolver,
 * so the values a submit handler receives are already the write shape.
 */
export function buildPayload(
  operation: OperationDef,
  rules: Rule[] | undefined,
  values: Record<string, unknown>,
  transforms: TransformRegistry,
  /** Fields the user may not see or change. They are neither validated nor sent. */
  excluded?: ReadonlySet<string>,
  /**
   * The form values the record started with. With them, an operation marked `partial` sends
   * only the fields that differ: a field that is not sent means "leave it as it is".
   */
  initial?: Record<string, unknown>,
): { payload: Record<string, unknown>; errors: FieldErrors; nested: NestedErrors; /** Nothing was changed, so there is nothing to send. Only for `partial` operations. */ unchanged: boolean } {
  const fields: Record<string, FieldDef> = {};
  const visibleValues: Record<string, unknown> = {};
  const requiredByRule: string[] = [];
  const partial = operation.partial === true && operation.kind !== "create" && initial !== undefined;
  const always = new Set(operation.alwaysSend ?? []);
  let changes = 0;

  for (const [name, field] of Object.entries(operation.write.fields)) {
    if (excluded?.has(name)) continue;
    const state = fieldState(rules, name, values);
    // A field hidden by a rule is not validated and not sent.
    if (!state.visible) continue;
    if (partial) {
      // Typing the old value back is not a change.
      const moved = !sameValue(values[name], initial?.[name]);
      if (moved) changes += 1;
      else if (!always.has(name)) continue;
    }
    fields[name] = state.required === undefined ? field : { ...field, required: state.required };
    if (state.required) requiredByRule.push(name);
    if (name in values) visibleValues[name] = values[name];
  }

  const payload = applyToWrite(operation.toWrite, visibleValues, transforms);
  const result = shapeToZod({ fields }).safeParse(payload);
  const errors: FieldErrors = {};
  const nested: NestedErrors = {};

  if (!result.success) {
    for (const issue of result.error.issues) {
      const name = String(issue.path[0] ?? "");
      if (!name) continue;
      const entry = { type: issue.code ?? "invalid", message: issue.message };
      const line = issue.path[1];
      if (typeof line === "number" && issue.path.length >= 3) {
        // An error inside a line of a list belongs to that cell, not to the whole list.
        const lines = (nested[name] ??= []);
        const cells = (lines[line] ??= {});
        cells[String(issue.path[2])] ??= entry;
      } else if (!errors[name]) errors[name] = entry;
    }
  }
  for (const name of requiredByRule) {
    if (!errors[name] && isEmpty(payload[name])) errors[name] = { type: "required", message: errorKeys.required };
  }

  return { payload: result.success ? result.data : payload, errors, nested, unchanged: partial && changes === 0 };
}

/** Whether two form values are the same thing: the same text, number or flag, or lists and objects with the same content. */
export function sameValue(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function getPath(source: unknown, path: string | undefined): unknown {
  if (!path) return undefined;
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export type ServerErrors = {
  /** Errors for fields the form has, by field name. */
  fields: Record<string, string>;
  /** Form-level message plus errors for fields the form does not show. */
  form: string[];
};

/** Maps an API validation error body onto form fields, following the API's conventions. */
export function mapServerErrors(
  body: unknown,
  convention: ValidationErrorConvention,
  knownFields: string[],
  /** List fields whose lines can carry errors of their own: `lines.2.quantity` stays on that cell. */
  listFields: string[] = [],
): ServerErrors {
  const out: ServerErrors = { fields: {}, form: [] };
  const lists = new Set(listFields);
  const entries = getPath(body, convention.errorsPath);
  const known = new Set(knownFields);

  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (entry === null || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const message = String(record[convention.messageKey] ?? "");
      // "address.city" and "items.2.name" land on the top-level field that owns them.
      const parts = String(record[convention.fieldKey] ?? "").replace(/\[(\d+)\]/g, ".$1").split(".");
      const name = parts[0] ?? "";
      if (!message) continue;
      if (lists.has(name) && parts.length >= 3 && /^\d+$/.test(parts[1] ?? "")) out.fields[`${name}.${parts[1]}.${parts[2]}`] ??= message;
      else if (known.has(name)) out.fields[name] ??= message;
      else out.form.push(name ? `${name}: ${message}` : message);
    }
  }

  const summary = getPath(body, convention.messagePath);
  if (typeof summary === "string" && summary && Object.keys(out.fields).length === 0 && out.form.length === 0) {
    out.form.push(summary);
  }
  return out;
}

export function buildPath(template: string, params: Record<string, string | number> | undefined): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params?.[name];
    if (value === undefined) throw new Error(`ftg: missing path parameter "${name}" for ${template}. Pass it in the "params" prop.`);
    return encodeURIComponent(String(value));
  });
}
