import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, state, setState, total, rows, table } = runtime;
  const from = rows.length === 0 ? 0 : (state.page - 1) * state.size + 1;
  // In a tree the pages count top-level rows, not everything under them.
  const shown = runtime.pageRows ?? rows.length;
  const to = (state.page - 1) * state.size + shown;
  const rtl = runtime.direction === "rtl";
  const format = (value: number) => new Intl.NumberFormat(runtime.locale).format(value);
  // A pivot is a summary of every row: there are no pages to turn.
  if (runtime.pivot?.on) return null;
  // A grouped table shows every group at once: pages would cut groups in two.
  if (runtime.groups !== undefined) {
    return (
      <span className="tabular-nums text-muted-foreground" data-ftg-groups>
        {t("ftg.table.groups", { count: format(runtime.groups) })}
      </span>
    );
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{t("ftg.table.rowsPerPage")}</span>
        <ui.Select value={String(state.size)} onValueChange={(next) => setState({ size: Number(next) })}>
          <ui.SelectTrigger className="h-8 w-20" aria-label={t("ftg.table.rowsPerPage")}>
            <ui.SelectValue />
          </ui.SelectTrigger>
          <ui.SelectContent>
            {table.pageSizes.map((size) => (
              <ui.SelectItem key={size} value={String(size)}>
                {String(size)}
              </ui.SelectItem>
            ))}
          </ui.SelectContent>
        </ui.Select>
      </div>
      <span className="tabular-nums text-muted-foreground" data-ftg-range>
        {total === undefined ? t("ftg.table.rangeOpen", { from: format(from), to: format(to) }) : t("ftg.table.range", { from: format(from), to: format(to), total: format(total) })}
      </span>
      <div className="flex items-center gap-1">
        <ui.Button type="button" variant="outline" size="sm" disabled={state.page <= 1} aria-label={t("ftg.table.previous")} onClick={() => setState({ page: state.page - 1 })}>
          <span aria-hidden="true">{rtl ? "›" : "‹"}</span>
        </ui.Button>
        <ui.Button type="button" variant="outline" size="sm" disabled={!runtime.hasNext} aria-label={t("ftg.table.next")} onClick={() => setState({ page: state.page + 1 })}>
          <span aria-hidden="true">{rtl ? "‹" : "›"}</span>
        </ui.Button>
      </div>
    </>
  );
}
