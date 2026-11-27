import type { FieldDef, ModelDef, OperationDef } from "../../core/types";
import { fieldToZod } from "../../core/zod";
import { pickWidget } from "../openapi/ir";

// Sample data worked out from a schema. Shared by the generated tests and the live preview,
// so both show the same record and the same choices.

const UUID = "00000000-0000-4000-8000-000000000001";
const DATE = "2026-01-15";
/** What a person types into a `datetime-local` input, and the same instant on the wire. */
const DATETIME_INPUT = "2026-01-15T10:30";
const DATETIME_WIRE = "2026-01-15T10:30:00.000Z";

/** Plausible values for a field, most specific first. The first one the field's own validation accepts is used. */
function candidates(name: string, field: FieldDef, mode: "input" | "wire", example: unknown): unknown[] {
  const list: unknown[] = [];
  if (field.example !== undefined) list.push(field.example);
  if (example !== undefined) list.push(example);
  switch (field.type) {
    case "enum":
      list.push(...(field.values ?? []));
      break;
    case "boolean":
      list.push(true);
      break;
    case "date":
      list.push(DATE);
      break;
    case "datetime":
      list.push(mode === "input" ? DATETIME_INPUT : DATETIME_WIRE);
      break;
    case "integer":
    case "number":
      // A length of time is typed as hours and minutes: a whole minute survives the trip in any unit.
      if (/duration/i.test(name)) list.push(60, 3600);
      list.push(...[field.minimum, 1, 0, field.maximum].filter((value) => value !== undefined));
      break;
    case "string": {
      if (field.format === "email") list.push("user@example.com");
      if (field.format === "uri") list.push("https://example.com");
      if (field.format === "uuid") list.push(UUID);
      if (field.format === "password") list.push("Str0ng-Passw0rd");
      if (field.format === "time" || field.format === "partial-time") list.push("10:30");
      if (field.format === "duration") list.push("PT1H30M");
      if (field.format === "month" || field.format === "year-month") list.push("2026-01");
      if (field.format === "color" || /colou?r$/i.test(name)) list.push("#3366cc");
      if (/^slug$|Slug$/.test(name)) list.push("sample-text", "sample");
      if (/otp|verification_?code|one_?time/i.test(name)) list.push("123456", "1234", "12345678", "12345");
      if (/phone|mobile|tel$/i.test(name)) list.push("+989121234567", "09121234567", "1234567890");
      const generic = ["Sample", "Sample text", "A", "1", "12345", "ABC-123", "a".repeat(field.minLength ?? 1)];
      list.push(...generic, ...generic.map((value) => value.slice(0, field.maxLength ?? value.length)));
      break;
    }
    case "array": {
      // A list of lines: as many as the API asks for, each with its required fields filled in
      // and the others as an untouched input leaves them.
      if (field.items && field.items.type !== "object") {
        // A list of plain values: as many as the API asks for, and no two the same (a list of choices holds each once).
        const wanted = Math.max(1, field.minItems ?? 1);
        if (field.items.type === "enum") {
          if ((field.items.values?.length ?? 0) >= wanted) list.push((field.items.values ?? []).slice(0, wanted));
        } else if (wanted === 1) {
          const item = pick(name, { ...field.items, required: true }, mode);
          if (item !== undefined) list.push([item]);
        }
        break;
      }
      if (field.items?.type !== "object") break;
      const line: Record<string, unknown> = {};
      for (const [sub, subField] of Object.entries(field.items.fields ?? {})) {
        const value = subField.required ? pick(sub, subField, mode) : mode === "input" ? pickWidget(subField, sub).empty : undefined;
        if (subField.required && value === undefined) return list;
        if (value !== undefined) line[sub] = value;
      }
      list.push(Array.from({ length: Math.max(1, field.minItems ?? 1) }, () => ({ ...line })));
      break;
    }
    case "object": {
      // A map: one pair is enough to show it travels.
      if (!field.additional || Object.keys(field.fields ?? {}).length > 0) break;
      const value = pick("value", { ...field.additional, required: true }, mode);
      if (value !== undefined) list.push({ sample: value });
      break;
    }
    default:
      break;
  }
  return list;
}

export function pick(name: string, field: FieldDef, mode: "input" | "wire", example?: unknown): unknown {
  // Lines are made of values that were each checked already; what an input leaves empty is cleaned up on submit.
  if (field.type === "array") return candidates(name, field, mode, example)[0];
  const schema = fieldToZod({ ...field, required: true, nullable: false });
  return candidates(name, field, mode, example).find((value) => schema.safeParse(value).success);
}

/** A valid value for a field that is not the one it has now, for a test that changes it. */
export function pickOther(name: string, field: FieldDef, current: unknown): unknown {
  const schema = fieldToZod({ ...field, required: true, nullable: false });
  const extra = field.type === "string" ? ["Changed", "Changed text", "B", "2", "54321", "XYZ-789"] : field.type === "integer" || field.type === "number" ? [2, 3, 10] : [];
  return [...extra, ...candidates(name, field, "input", undefined)].find((value) => String(value) !== String(current ?? "") && schema.safeParse(value).success);
}

/** A record as the API would return it, with values the write shape also accepts. */
export function buildRecord(model: ModelDef, operation: OperationDef): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  const value = (name: string, read: FieldDef, write: FieldDef | undefined): unknown => {
    const needed = read.required || write?.required;
    if (!needed) return read.nullable ? null : undefined;
    if (read.type === "object") {
      const inner: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(read.fields ?? {})) {
        const subValue = value(key, sub, undefined);
        if (subValue !== undefined) inner[key] = subValue;
      }
      return inner;
    }
    // A list of plain values (tags, chosen options): one the write shape accepts.
    if (read.type === "array" && read.items?.type !== "object") return pick(name, write?.type === "array" ? write : read, "wire") ?? [];
    if (read.type === "array") {
      // The lines the write shape insists on, as the API would return them.
      const lines = write?.type === "array" && write.items?.type === "object" && read.items?.type === "object" ? Math.max(write.minItems ?? 0, 0) : 0;
      return Array.from({ length: lines }, () => {
        const line: Record<string, unknown> = {};
        for (const [key, sub] of Object.entries(read.items?.fields ?? {})) {
          const subValue = value(key, sub, write?.items?.fields?.[key]);
          if (subValue !== undefined) line[key] = subValue;
        }
        return line;
      });
    }
    return pick(name, write ?? read, "wire", read.example) ?? pick(name, read, "wire");
  };
  for (const [name, read] of Object.entries(model.fields)) {
    const result = value(name, read, operation.write.fields[name]);
    if (result !== undefined) record[name] = result;
  }
  // A relation's ID must be one the write shape accepts.
  for (const [name, write] of Object.entries(operation.write.fields)) {
    if (!write.relation) continue;
    if (write.relation.many) {
      // A list of IDs is read back as a list of references.
      const ids = pick(name, write, "wire");
      const relation = write.relation;
      record[relation.readField] = (Array.isArray(ids) ? ids : []).map((id) => ({ [relation.idKey]: id, ...(relation.labelKey ? { [relation.labelKey]: "Sample" } : {}) }));
      continue;
    }
    const related = (record[write.relation.readField] ??= {}) as Record<string, unknown>;
    related[write.relation.idKey] = pick(name, write, "wire");
    if (write.relation.labelKey) related[write.relation.labelKey] ??= "Sample";
  }
  return record;
}

