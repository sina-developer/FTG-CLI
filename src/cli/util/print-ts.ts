/** Marks a value that is printed as source code instead of a literal, for example an identifier. */
export class Raw {
  code: string;
  constructor(code: string) {
    this.code = code;
  }
}

export const raw = (code: string) => new Raw(code);

const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Prints plain data as a TypeScript literal. Deterministic: key order is insertion order,
 * which the generators keep stable, so the same spec always produces the same file.
 * Short objects and arrays stay on one line.
 */
export function printTs(value: unknown, indent = 0, width = 100): string {
  if (value instanceof Raw) return value.code;
  if (value === null || typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (value === undefined) return "undefined";

  const pad = "  ".repeat(indent);
  const inner = "  ".repeat(indent + 1);

  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => printTs(item, indent + 1, width));
    const oneLine = `[${items.join(", ")}]`;
    if (!oneLine.includes("\n") && pad.length + oneLine.length <= width) return oneLine;
    return `[\n${items.map((item) => `${inner}${item},`).join("\n")}\n${pad}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return "{}";
  const parts = entries.map(
    ([key, item]) => `${identifier.test(key) ? key : JSON.stringify(key)}: ${printTs(item, indent + 1, width)}`,
  );
  const oneLine = `{ ${parts.join(", ")} }`;
  if (!oneLine.includes("\n") && pad.length + oneLine.length <= width) return oneLine;
  return `{\n${parts.map((part) => `${inner}${part},`).join("\n")}\n${pad}}`;
}
