import type { FieldDef } from "../core/types";

/**
 * The data half of a cell type: what the CLI needs to pick a default cell for a model field.
 * Like widgets, a released name is permanent: tables in projects reference cells by name.
 */
export type CellMeta = {
  name: string;
  /** Package version that introduced it. */
  since: string;
  description: string;
  /** How well it fits a model field: 0 = never, higher wins. Same scale as widgets. */
  match: (field: FieldDef, name: string) => number;
  /** Default column width in pixels. */
  width: number;
  align: "start" | "end" | "center";
  /** One-line terminal sketch of a value. */
  sketch: string;
};

export const cellMetas: CellMeta[] = [
  {
    name: "text",
    since: "0.2.0",
    description: "Plain text. The fallback for any field. Long text is cut with an ellipsis.",
    match: (field) => (field.type === "string" ? 10 : 1),
    width: 200,
    align: "start",
    sketch: "Sample text",
  },
  {
    name: "number",
    since: "0.2.0",
    description: "Number, formatted for the locale and aligned to the end.",
    match: (field) => (field.type === "integer" || field.type === "number" ? 10 : 0),
    width: 120,
    align: "end",
    sketch: "1,250",
  },
  {
    name: "money",
    since: "0.2.0",
    description: "Amount with its currency. Minor units from the API are shown as major units.",
    match: (field) => (field.money ? 50 : 0),
    width: 140,
    align: "end",
    sketch: "$49.99",
  },
  {
    name: "date",
    since: "0.2.0",
    description: "Calendar day, shown as written, never shifted by timezone.",
    match: (field) => (field.type === "date" ? 10 : 0),
    width: 130,
    align: "start",
    sketch: "Jan 15, 2026",
  },
  {
    name: "datetime",
    since: "0.2.0",
    description: "Instant, shown in the viewer's timezone.",
    match: (field) => (field.type === "datetime" ? 10 : 0),
    width: 180,
    align: "start",
    sketch: "Jan 15, 2026 10:30",
  },
  {
    name: "badge",
    since: "0.2.0",
    description: "Enum value as a badge with its translated label.",
    match: (field) => (field.type === "enum" ? 20 : 0),
    width: 140,
    align: "start",
    sketch: "( Active )",
  },
  {
    name: "boolean",
    since: "0.2.0",
    description: "Yes or no.",
    match: (field) => (field.type === "boolean" ? 10 : 0),
    width: 110,
    align: "start",
    sketch: "Yes",
  },
  {
    name: "email",
    since: "0.2.0",
    description: "Email address as a mailto link.",
    match: (field) => (field.type === "string" && field.format === "email" ? 50 : 0),
    width: 240,
    align: "start",
    sketch: "name@example.com",
  },
  {
    name: "link",
    since: "0.2.0",
    description: "URL as a link. Only http, https, mailto and tel are followed.",
    match: (field) => (field.type === "string" && field.format === "uri" ? 50 : 0),
    width: 220,
    align: "start",
    sketch: "example.com ↗",
  },
  {
    name: "list",
    since: "0.11.0",
    description: "A list of values or of references (tags, roles): their names side by side. `options.label` names the key of a reference to show (`name` when not set).",
    match: (field) => (field.type === "array" && field.items?.type !== "object" ? 20 : 0),
    width: 220,
    align: "start",
    sketch: "( One ) ( Two )",
  },
];

export const cellMetaByName: Record<string, CellMeta> = Object.fromEntries(cellMetas.map((meta) => [meta.name, meta]));

/** Picks the default cell for a field: the highest `match` score, the first one on a tie. */
export function pickCell(field: FieldDef, name: string): CellMeta {
  let best = cellMetas[0] as CellMeta;
  let bestScore = 0;
  for (const meta of cellMetas) {
    const score = meta.match(field, name);
    if (score > bestScore) {
      best = meta;
      bestScore = score;
    }
  }
  return best;
}
