import type { ReactNode } from "react";
import type { ColumnView } from "../core/table-types";
import type { FieldDef } from "../core/types";
import type { FtgUiContract } from "../core/ui-contract";
import type { Translate } from "../widgets/types";

/** Props every cell renderer receives. New optional props may be added in minor versions. */
export type CellProps = {
  value: unknown;
  row: Record<string, unknown>;
  column: ColumnView;
  /** The model field behind the column, when there is one. */
  field?: FieldDef;
  ui: FtgUiContract;
  t: Translate;
  locale: string;
};

export type CellComponent = (props: CellProps) => ReactNode;

const EMPTY = "—";
const isEmpty = (value: unknown) => value === null || value === undefined || value === "";

/** Only these schemes are followed; anything else (javascript:, data:) is shown as plain text. */
export function safeHref(value: string): string | undefined {
  if (/^(https?:|mailto:|tel:)/i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  return undefined;
}

function text({ value }: CellProps) {
  if (isEmpty(value)) return EMPTY;
  const shown = typeof value === "object" ? JSON.stringify(value) : String(value);
  return (
    <span className="block truncate" title={shown}>
      {shown}
    </span>
  );
}

function number({ value, locale }: CellProps) {
  if (typeof value !== "number") return isEmpty(value) ? EMPTY : String(value);
  return <span className="tabular-nums">{new Intl.NumberFormat(locale).format(value)}</span>;
}

function money({ value, field, locale, row }: CellProps) {
  if (typeof value !== "number") return isEmpty(value) ? EMPTY : String(value);
  const hint = field?.money;
  const amount = hint?.unit === "minor" ? value / 10 ** hint.exponent : value;
  const currency = hint?.currency ?? (hint?.currencyField ? String(row[hint.currencyField] ?? "") : "");
  let shown: string;
  try {
    shown = currency ? new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount) : new Intl.NumberFormat(locale).format(amount);
  } catch {
    // An unknown currency code: show the number and the code as given.
    shown = `${new Intl.NumberFormat(locale).format(amount)} ${currency}`;
  }
  return <span className="tabular-nums">{shown}</span>;
}

function date({ value, locale }: CellProps) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return isEmpty(value) ? EMPTY : String(value);
  const [year, month, day] = value.slice(0, 10).split("-").map(Number) as [number, number, number];
  // A calendar day has no timezone: format it in UTC so it is never shown as the day before.
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
}

function datetime({ value, locale }: CellProps) {
  if (typeof value !== "string") return isEmpty(value) ? EMPTY : String(value);
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(instant);
}

function badge({ value, column, ui, t }: CellProps) {
  if (isEmpty(value)) return EMPTY;
  const choice = column.choices?.find((entry) => entry.value === String(value));
  const label = choice ? t(choice.label) : String(value);
  const Badge = ui.Badge;
  return Badge ? <Badge variant="secondary">{label}</Badge> : label;
}

function boolean({ value, t }: CellProps) {
  if (typeof value !== "boolean") return EMPTY;
  return t(value ? "ftg.table.yes" : "ftg.table.no");
}

function email({ value }: CellProps) {
  if (typeof value !== "string" || value === "") return EMPTY;
  return (
    <a className="block truncate underline-offset-4 hover:underline" href={`mailto:${value}`} title={value}>
      {value}
    </a>
  );
}

function link({ value }: CellProps) {
  if (typeof value !== "string" || value === "") return EMPTY;
  const href = safeHref(value);
  const shown = value.replace(/^https?:\/\//i, "");
  if (!href) return <span className="block truncate">{value}</span>;
  return (
    <a className="block truncate underline-offset-4 hover:underline" href={href} target="_blank" rel="noreferrer noopener" title={value}>
      {shown}
    </a>
  );
}

const LABEL_KEYS = ["name", "title", "label", "code"];

/** The texts of a list value: the label of each reference, the translated label of each choice, or the value itself. */
export function listLabels(value: unknown, column: ColumnView, t: Translate): string[] {
  if (!Array.isArray(value)) return [];
  const key = typeof column.options?.label === "string" ? column.options.label : undefined;
  const labels: string[] = [];
  for (const entry of value) {
    if (isEmpty(entry)) continue;
    if (typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const shown = record[key ?? LABEL_KEYS.find((candidate) => !isEmpty(record[candidate])) ?? "id"];
      if (!isEmpty(shown)) labels.push(String(shown));
      continue;
    }
    const choice = column.choices?.find((candidate) => candidate.value === String(entry));
    labels.push(choice ? t(choice.label) : String(entry));
  }
  return labels;
}

/** How many of a list are shown before the rest is counted. The full list is in the tooltip. */
const LIST_SHOWN = 3;

function list({ value, column, ui, t }: CellProps) {
  const labels = listLabels(value, column, t);
  if (labels.length === 0) return EMPTY;
  const Badge = ui.Badge;
  const all = labels.join(", ");
  if (!Badge) {
    return (
      <span className="block truncate" title={all}>
        {all}
      </span>
    );
  }
  const rest = labels.length - LIST_SHOWN;
  return (
    <span className="flex items-center gap-1 overflow-hidden" title={all} data-ftg-list={labels.length}>
      {labels.slice(0, LIST_SHOWN).map((label, index) => (
        <Badge key={`${index}:${label}`} variant="secondary" className="shrink-0">
          {label}
        </Badge>
      ))}
      {rest > 0 ? <span className="shrink-0 text-xs text-muted-foreground">{`+${rest}`}</span> : null}
    </span>
  );
}

/** One entry per cell meta in `src/cells/metas.ts`. Text is always escaped; no cell renders HTML. */
export const builtinCells: Record<string, CellComponent> = { text, number, money, date, datetime, badge, boolean, email, link, list };
