import type { TableFeatureProps } from "../types";

const COUNT = "#count";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, pivot } = runtime;
  // A pivot needs one column down the side and another across the top.
  if (!pivot || !pivot.defaults) return null;
  const defaults = pivot.defaults;
  const current = { rows: pivot.rows, columns: pivot.columns, value: pivot.value };
  const picker = (label: string, value: string, items: { value: string; label: string }[], change: (next: string) => void) => (
    <ui.Select value={value} onValueChange={change}>
      <ui.SelectTrigger className="h-8 w-auto min-w-32" aria-label={label}>
        <ui.SelectValue placeholder={label} />
      </ui.SelectTrigger>
      <ui.SelectContent>
        {items.map((item) => (
          <ui.SelectItem key={item.value} value={item.value}>
            {`${label}: ${item.label}`}
          </ui.SelectItem>
        ))}
      </ui.SelectContent>
    </ui.Select>
  );
  const dimensions = pivot.dimensions.map((column) => ({ value: column.name, label: t(column.header) }));
  const measures = [
    ...pivot.measures.map((column) => ({ value: column.name, label: t("ftg.table.pivotOf", { aggregate: t(`ftg.table.aggregate.${column.aggregate}`), column: t(column.header) }) })),
    { value: COUNT, label: t("ftg.table.pivotCount") },
  ];
  return (
    <>
      <ui.Button type="button" variant={pivot.on ? "default" : "outline"} size="sm" onClick={() => pivot.set(pivot.on ? undefined : defaults)}>
        {t("ftg.table.pivot")}
      </ui.Button>
      {pivot.on ? (
        <>
          {/* Picking the column that is already on the other side swaps the two. */}
          {picker(t("ftg.table.pivotRows"), current.rows, dimensions, (next) => pivot.set({ ...current, rows: next, columns: next === current.columns ? current.rows : current.columns }))}
          {picker(t("ftg.table.pivotColumns"), current.columns, dimensions, (next) => pivot.set({ ...current, columns: next, rows: next === current.rows ? current.columns : current.rows }))}
          {picker(t("ftg.table.pivotValues"), current.value, measures, (next) => pivot.set({ ...current, value: next }))}
        </>
      ) : null}
    </>
  );
}
