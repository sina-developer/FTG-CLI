import { useEffect, useMemo, useState } from "react";
import { normalizeDigits } from "../../core/normalize";
import type { WidgetProps } from "../types";

const MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

const split = (value: unknown): { year: string; month: string } => {
  const match = /^(\d{4})-(\d{2})$/.exec(typeof value === "string" ? value : "");
  return { year: match?.[1] ?? "", month: match?.[2] ?? "" };
};
/** The value once both parts are there; nothing until then, so a half-filled field counts as empty. */
const join = (year: string, month: string) => (/^\d{4}$/.test(year) && month !== "" ? `${year}-${month}` : "");

export function Widget(props: WidgetProps) {
  const { ui, t, locale } = props;
  const [parts, setParts] = useState(() => split(props.value));

  // Follow outside changes (prefill, reset) without wiping a half-typed year.
  useEffect(() => {
    if (join(parts.year, parts.month) !== (props.value ?? "")) setParts(split(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  const names = useMemo(() => {
    try {
      // Months of the Gregorian calendar in the user's language, whatever calendar the locale prefers.
      const format = new Intl.DateTimeFormat(`${locale}-u-ca-gregory`, { month: "long", timeZone: "UTC" });
      return MONTHS.map((_month, index) => format.format(new Date(Date.UTC(2020, index, 1))));
    } catch {
      return MONTHS;
    }
  }, [locale]);

  const change = (next: { year: string; month: string }) => {
    setParts(next);
    props.onChange(join(next.year, next.month));
  };

  return (
    <div className="flex items-center gap-2" data-ftg-widget="month">
      <ui.Select
        value={parts.month}
        disabled={props.disabled}
        onValueChange={(month) => {
          change({ ...parts, month });
          props.onBlur();
        }}
      >
        <ui.SelectTrigger id={props.id} className="w-full" aria-label={t("ftg.month.month")} aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy}>
          <ui.SelectValue placeholder={t("ftg.month.month")} />
        </ui.SelectTrigger>
        <ui.SelectContent>
          {MONTHS.map((month, index) => (
            <ui.SelectItem key={month} value={month}>
              {names[index] ?? month}
            </ui.SelectItem>
          ))}
        </ui.SelectContent>
      </ui.Select>
      <ui.Input
        id={`${props.id}--year`}
        type="text"
        inputMode="numeric"
        dir="ltr"
        maxLength={4}
        className="w-24"
        value={parts.year}
        placeholder={t("ftg.month.year")}
        aria-label={t("ftg.month.year")}
        aria-invalid={props.invalid || undefined}
        disabled={props.disabled}
        onChange={(event) => change({ ...parts, year: normalizeDigits(event.target.value).replace(/\D/g, "").slice(0, 4) })}
        onBlur={props.onBlur}
      />
    </div>
  );
}
