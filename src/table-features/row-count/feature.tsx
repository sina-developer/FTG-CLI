import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { t, rows, total, locale } = runtime;
  const format = (value: number) => new Intl.NumberFormat(locale).format(value);
  const text =
    total !== undefined && rows.length < total && runtime.has("virtual-scroll")
      ? t("ftg.table.rowsLoaded", { loaded: format(rows.length), total: format(total) })
      : t("ftg.table.rows", { count: format(total ?? rows.length) });
  return (
    <span className="tabular-nums text-muted-foreground" data-ftg-row-count>
      {text}
    </span>
  );
}
