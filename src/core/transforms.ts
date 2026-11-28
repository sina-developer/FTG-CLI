import { normalizeChars, normalizeDigits } from "./normalize";
import type { TransformStep } from "./types";

/**
 * A transform moves one value between shapes.
 * - `toForm` runs on prefill: it reads the API record and returns the form value.
 * - `toWrite` runs on submit: it reads the form value and returns what the API gets.
 *   Returning `undefined` leaves the field out of the payload.
 *
 * Names are never removed or repurposed once released; add a new name instead.
 */
export type TransformDefinition = {
  /** Version that introduced it. */
  since: string;
  /** `registry` is the registry the step itself was found in, for transforms that run other steps. */
  toForm?: (step: TransformStep, record: Record<string, unknown>, registry?: TransformRegistry) => unknown;
  toWrite?: (step: TransformStep, value: unknown, registry?: TransformRegistry) => unknown;
};

export type TransformRegistry = Record<string, TransformDefinition>;

function getPath(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export const builtinTransforms: TransformRegistry = {
  /** Same name in both shapes. */
  copy: {
    since: "0.1.0",
    toForm: (step, record) => record[step.field],
  },
  /** read `country: { id, name }` → form `countryId`. */
  nestedId: {
    since: "0.1.0",
    toForm: (step, record) => getPath(record[String(step.from)], String(step.idKey ?? "id")),
  },
  /** read `roles: [{ id, name }, …]` → form `roleIds: [id, …]`. */
  nestedIds: {
    since: "0.9.0",
    toForm: (step, record) => {
      const list = record[String(step.from)];
      if (!Array.isArray(list)) return list === undefined || list === null ? [] : list;
      return list.map((entry) => (entry !== null && typeof entry === "object" ? getPath(entry, String(step.idKey ?? "id")) : entry));
    },
  },
  /**
   * A number that is `by` times larger in the input than on the wire: a share kept as 0.15 and
   * typed as 15 (percent) has `by: 100`.
   */
  scale: {
    since: "0.9.0",
    toForm: (step, record) => {
      const value = record[step.field];
      const by = Number(step.by ?? 1);
      return typeof value === "number" ? Math.round(value * by * 1e6) / 1e6 : value;
    },
    toWrite: (step, value) => {
      const by = Number(step.by ?? 1);
      return typeof value === "number" && by !== 0 ? Math.round((value / by) * 1e8) / 1e8 : value;
    },
  },
  /** "" → null (nullable) or left out (optional). Required fields keep "" so validation reports them. */
  emptyToNull: {
    since: "0.1.0",
    toWrite: (step, value) => {
      if (value !== "" && value !== undefined && value !== null) return value;
      if (step.nullable) return null;
      if (step.required) return value === null ? undefined : value;
      return undefined;
    },
  },
  /** Minor units on the wire, major units in the input. `exponent: 0` is a no-op. */
  moneyUnits: {
    since: "0.1.0",
    toForm: (step, record) => {
      const value = record[step.field];
      const factor = 10 ** Number(step.exponent ?? 0);
      return typeof value === "number" ? value / factor : value;
    },
    toWrite: (step, value) => {
      const factor = 10 ** Number(step.exponent ?? 0);
      return typeof value === "number" ? Math.round(value * factor) : value;
    },
  },
  /**
   * Runs `steps` on every line of a list field (invoice lines, order items): the same
   * transforms a field of the form gets, applied to the fields of each line.
   */
  items: {
    since: "0.5.0",
    toForm: (step, record, registry) => {
      const lines = record[step.field];
      if (!Array.isArray(lines)) return lines;
      const steps = Array.isArray(step.steps) ? (step.steps as TransformStep[]) : [];
      return lines.map((line) => (line !== null && typeof line === "object" ? applyToForm(steps, line as Record<string, unknown>, registry) : line));
    },
    toWrite: (step, value, registry) => {
      if (!Array.isArray(value)) return value;
      const steps = Array.isArray(step.steps) ? (step.steps as TransformStep[]) : [];
      return value.map((line) => (line !== null && typeof line === "object" ? applyToWrite(steps, line as Record<string, unknown>, registry) : line));
    },
  },
  /**
   * Runs `steps` on the fields of one object (an address inside a customer): what `items` does
   * for every line of a list. An optional object whose fields are all empty is left out.
   */
  fields: {
    since: "0.12.0",
    toForm: (step, record, registry) => {
      const inner = record[step.field];
      if (inner === null || typeof inner !== "object" || Array.isArray(inner)) return inner;
      const steps = Array.isArray(step.steps) ? (step.steps as TransformStep[]) : [];
      return applyToForm(steps, inner as Record<string, unknown>, registry);
    },
    toWrite: (step, value, registry) => {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
      const steps = Array.isArray(step.steps) ? (step.steps as TransformStep[]) : [];
      const out = applyToWrite(steps, value as Record<string, unknown>, registry);
      const filled = Object.values(out).some((entry) => entry !== undefined && entry !== null && entry !== "" && !(Array.isArray(entry) && entry.length === 0));
      if (!filled && !step.required) return step.nullable ? null : undefined;
      return out;
    },
  },
  /** Persian/Arabic digits → ASCII. For phone, ID and code fields. */
  normalizeDigits: {
    since: "0.1.0",
    toWrite: (_step, value) => (typeof value === "string" ? normalizeDigits(value) : value),
  },
  /** Arabic yeh/kaf → Persian, and trims. For free text. */
  normalizeText: {
    since: "0.1.0",
    toWrite: (_step, value) => (typeof value === "string" ? normalizeChars(value).trim() : value),
  },
  /** UTC ISO 8601 on the wire ↔ the local value of a `datetime-local` input. */
  datetimeUtc: {
    since: "0.1.0",
    toForm: (step, record) => {
      const value = record[step.field];
      if (typeof value !== "string" || value === "") return value;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
      return local.toISOString().slice(0, 16);
    },
    toWrite: (_step, value) => {
      if (typeof value !== "string" || value === "") return value;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : date.toISOString();
    },
  },
};

/** read record → form values for one operation. Later steps for a field see earlier results. */
export function applyToForm(
  steps: TransformStep[],
  record: Record<string, unknown>,
  registry: TransformRegistry = builtinTransforms,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const step of steps) {
    const transform = registry[step.kind];
    if (!transform?.toForm) continue;
    const source = step.field in out ? { ...record, [step.field]: out[step.field] } : record;
    out[step.field] = transform.toForm(step, source, registry);
  }
  return out;
}

/** form values → write payload for one operation. Steps for the same field run in order. */
export function applyToWrite(
  steps: TransformStep[],
  values: Record<string, unknown>,
  registry: TransformRegistry = builtinTransforms,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const step of steps) {
    const transform = registry[step.kind];
    if (!transform?.toWrite || !(step.field in out)) continue;
    const next = transform.toWrite(step, out[step.field], registry);
    if (next === undefined) delete out[step.field];
    else out[step.field] = next;
  }
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}
