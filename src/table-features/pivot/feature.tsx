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
  // Each side has a first column and, optionally, a second one that splits it further.
  const [rowFirst = "", rowSecond = ""] = current.rows.split(",");
  const [columnFirst = "", columnSecond = ""] = current.columns.split(",");
  const NONE = "__none";
  const join = (first: string, second: string) => (second && second !== NONE && second !== first ? `${first},${second}` : first);
  const used = [rowFirst, rowSecond, columnFirst, columnSecond].filter(Boolean);
  const free = (keep: string) => [{ value: NONE, label: t("ftg.table.noGroup") }, ...dimensions.filter((item) => item.value === keep || !used.includes(item.value))];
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
          {picker(t("ftg.table.pivotRows"), rowFirst, dimensions, (next) => pivot.set({ ...current, rows: join(next, rowSecond === next ? "" : rowSecond), columns: next === columnFirst ? join(rowFirst, columnSecond) : next === columnSecond ? columnFirst : current.columns }))}
          {dimensions.length > 2 ? picker(t("ftg.table.pivotRowsThen"), rowSecond || NONE, free(rowSecond), (next) => pivot.set({ ...current, rows: join(rowFirst, next) })) : null}
          {picker(t("ftg.table.pivotColumns"), columnFirst, dimensions, (next) => pivot.set({ ...current, columns: join(next, columnSecond === next ? "" : columnSecond), rows: next === rowFirst ? join(columnFirst, rowSecond) : next === rowSecond ? rowFirst : current.rows }))}
          {dimensions.length > 2 ? picker(t("ftg.table.pivotColumnsThen"), columnSecond || NONE, free(columnSecond), (next) => pivot.set({ ...current, columns: join(columnFirst, next) })) : null}
          {picker(t("ftg.table.pivotValues"), current.value, measures, (next) => pivot.set({ ...current, value: next }))}
        </>
      ) : null}
    </>
  );
}
