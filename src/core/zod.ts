import { z } from "zod";
import type { FieldDef, Shape } from "./types";

/** Engine message keys used for validation errors. Translated by the form engine's `t`. */
export const errorKeys = {
  required: "ftg.error.required",
  invalid: "ftg.error.invalid",
  email: "ftg.error.email",
  url: "ftg.error.url",
  minLength: "ftg.error.minLength",
  maxLength: "ftg.error.maxLength",
  pattern: "ftg.error.pattern",
  min: "ftg.error.min",
  max: "ftg.error.max",
  integer: "ftg.error.integer",
  date: "ftg.error.date",
  enum: "ftg.error.enum",
  minItems: "ftg.error.minItems",
  maxItems: "ftg.error.maxItems",
} as const;

/** A message is encoded as `key|json params` so it survives Zod and is translated later. */
export function encodeMessage(key: string, params?: Record<string, unknown>): string {
  return params ? `${key}|${JSON.stringify(params)}` : key;
}

export function decodeMessage(message: string): { key: string; params?: Record<string, unknown> } {
  const index = message.indexOf("|");
  if (index === -1) return { key: message };
  try {
    return { key: message.slice(0, index), params: JSON.parse(message.slice(index + 1)) };
  } catch {
    return { key: message };
  }
}

/** Missing value (nothing, or an input left empty) → "required"; a value of the wrong type (NaN, text for a number) → "invalid". */
const required = {
  error: (issue: { input?: unknown }) =>
    issue.input === undefined || issue.input === null || issue.input === "" ? errorKeys.required : errorKeys.invalid,
};

function baseSchema(field: FieldDef): z.ZodType {
  switch (field.type) {
    case "string": {
      // A file: the file itself on its way to a multipart endpoint, or what an uploader gave back for it.
      if (field.format === "binary") {
        return z.custom<unknown>((value) => (typeof Blob !== "undefined" && value instanceof Blob) || (typeof value === "string" && value !== ""), errorKeys.required);
      }
      let s = z.string(required);
      // Checks run in order and the first failure is shown, so "empty" comes before "wrong format".
      // A required string must not be empty, whether or not the spec says minLength: 1.
      if (field.required || field.minLength === 1) s = s.min(1, errorKeys.required);
      if (field.minLength !== undefined && field.minLength > 1) {
        s = s.min(field.minLength, encodeMessage(errorKeys.minLength, { min: field.minLength }));
      }
      if (field.format === "email") s = s.regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, errorKeys.email);
      if (field.format === "uri") s = s.regex(/^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/, errorKeys.url);
      if (field.maxLength !== undefined) {
        s = s.max(field.maxLength, encodeMessage(errorKeys.maxLength, { max: field.maxLength }));
      }
      if (field.pattern) {
        try {
          s = s.regex(new RegExp(field.pattern), errorKeys.pattern);
        } catch {
          // A pattern JavaScript cannot compile is skipped; `ftg validate` reports it.
        }
      }
      return s;
    }
    case "integer":
    case "number": {
      let n = z.number(required);
      if (field.type === "integer") n = n.int(errorKeys.integer);
      if (field.minimum !== undefined) n = n.min(field.minimum, encodeMessage(errorKeys.min, { min: field.minimum }));
      if (field.maximum !== undefined) n = n.max(field.maximum, encodeMessage(errorKeys.max, { max: field.maximum }));
      return n;
    }
    case "boolean":
      return z.boolean(required);
    case "date":
      return z.string(required).regex(/^\d{4}-\d{2}-\d{2}$/, field.required ? errorKeys.required : errorKeys.date);
    case "datetime":
      return z.string(required).refine((v) => v !== "" && !Number.isNaN(new Date(v).getTime()), errorKeys.date);
    case "enum": {
      const values = field.values ?? [];
      return z
        .string(required)
        .refine((v) => values.includes(v), field.required ? errorKeys.required : errorKeys.enum);
    }
    case "object":
      // A map: any keys, every value of one kind.
      if (field.additional && Object.keys(field.fields ?? {}).length === 0) {
        return z.record(z.string(), fieldToZod({ ...field.additional, required: true }), required);
      }
      return shapeToZod({ fields: field.fields ?? {} });
    case "array": {
      let a = z.array(field.items ? fieldToZod({ ...field.items, required: true }) : z.unknown(), required);
      if (field.minItems !== undefined) a = a.min(field.minItems, encodeMessage(errorKeys.minItems, { min: field.minItems }));
      if (field.maxItems !== undefined) a = a.max(field.maxItems, encodeMessage(errorKeys.maxItems, { max: field.maxItems }));
      return a;
    }
  }
}

export function fieldToZod(field: FieldDef): z.ZodType {
  let schema = baseSchema(field);
  if (field.nullable) schema = schema.nullable();
  if (!field.required) schema = schema.optional();
  return schema;
}

/**
 * Builds the validation schema for a shape. The Model is the only source of validation:
 * the form, inline editing and the API client all go through this.
 */
export function shapeToZod(shape: Pick<Shape, "fields">): z.ZodType<Record<string, unknown>> {
  const entries: Record<string, z.ZodType> = {};
  for (const [name, field] of Object.entries(shape.fields)) entries[name] = fieldToZod(field);
  return z.object(entries) as unknown as z.ZodType<Record<string, unknown>>;
}
