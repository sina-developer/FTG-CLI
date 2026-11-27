import { useEffect, useState } from "react";
import { parseNumber } from "../../core/normalize";
import type { WidgetProps } from "../types";

type Pair = { key: string; value: string };

const toPairs = (value: unknown): Pair[] =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>).map(([key, entry]) => ({ key, value: entry === null || entry === undefined ? "" : String(entry) })) : [];

export function Widget(props: WidgetProps) {
  const { ui, t, field } = props;
  const numeric = field.additional?.type === "integer" || field.additional?.type === "number";
  // Rows are kept here as they are typed: a row with no key yet, or two rows with the same key,
  // can be on screen while the object the form holds cannot have them.
  const [pairs, setPairs] = useState<Pair[]>(() => toPairs(props.value));

  /** The object the rows stand for. A row without a key is not part of it; of two rows with one key, the later wins. */
  const toObject = (rows: Pair[]): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      const key = row.key.trim();
      if (key === "") continue;
      // Text that is not a number is kept as NaN, so validation flags it instead of dropping it.
      out[key] = numeric ? (row.value.trim() === "" ? null : (parseNumber(row.value) ?? Number.NaN)) : row.value;
    }
    return out;
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

  // Follow outside changes (prefill, reset) without wiping a row that is still being typed.
  useEffect(() => {
    if (!same(toObject(pairs), props.value)) setPairs(toPairs(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  const change = (next: Pair[]) => {
    setPairs(next);
    const object = toObject(next);
    if (!same(object, props.value)) props.onChange(object);
  };
  const edit = (index: number, part: keyof Pair, text: string) => change(pairs.map((pair, position) => (position === index ? { ...pair, [part]: text } : pair)));

  return (
    <div id={props.id} tabIndex={-1} className="flex flex-col gap-2 outline-none" aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy} data-ftg-widget="key-value">
      {pairs.length === 0 ? <p className="text-sm text-muted-foreground">{t("ftg.pairs.empty")}</p> : null}
      {pairs.map((pair, index) => (
        <div key={index} className="flex items-center gap-2" data-ftg-pair={index}>
          <ui.Input
            id={`${props.id}--key-${index}`}
            type="text"
            value={pair.key}
            placeholder={t("ftg.pairs.key")}
            aria-label={t("ftg.pairs.keyOf", { row: index + 1 })}
            disabled={props.disabled}
            onChange={(event) => edit(index, "key", event.target.value)}
            onBlur={props.onBlur}
          />
          <ui.Input
            id={`${props.id}--value-${index}`}
            type="text"
            inputMode={numeric ? "decimal" : "text"}
            value={pair.value}
            placeholder={t("ftg.pairs.value")}
            aria-label={t("ftg.pairs.valueOf", { row: index + 1 })}
            disabled={props.disabled}
            onChange={(event) => edit(index, "value", event.target.value)}
            onBlur={props.onBlur}
          />
          <ui.Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={props.disabled} aria-label={t("ftg.pairs.remove", { row: index + 1 })} onClick={() => change(pairs.filter((_pair, position) => position !== index))}>
            <span aria-hidden="true">×</span>
          </ui.Button>
        </div>
      ))}
      <div data-ftg-add-pair>
        <ui.Button type="button" variant="outline" size="sm" disabled={props.disabled} onClick={() => setPairs([...pairs, { key: "", value: "" }])}>
          {t("ftg.pairs.add")}
        </ui.Button>
      </div>
    </div>
  );
}
