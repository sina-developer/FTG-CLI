import type { TableFeatureProps } from "../types";

const NONE = "__none";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, groupBy, groupableColumns, setState } = runtime;
  if (groupableColumns.length === 0) return null;
  const label = t("ftg.table.groupBy");
  return (
    <>
      <ui.Select value={groupBy === "" ? NONE : groupBy} onValueChange={(next) => setState({ group: next === NONE ? "" : next })}>
        <ui.SelectTrigger className="h-8 w-auto min-w-36" aria-label={label}>
          <ui.SelectValue placeholder={label} />
        </ui.SelectTrigger>
        <ui.SelectContent>
          <ui.SelectItem value={NONE}>{`${label}: ${t("ftg.table.noGroup")}`}</ui.SelectItem>
          {groupableColumns.map((column) => (
            <ui.SelectItem key={column.name} value={column.name}>
              {`${label}: ${t(column.header)}`}
            </ui.SelectItem>
          ))}
        </ui.SelectContent>
      </ui.Select>
      {groupBy !== "" && runtime.openState ? (
        <ui.Button type="button" variant="ghost" size="sm" onClick={() => runtime.setAllOpen(runtime.openState !== "all")}>
          {t(runtime.openState === "all" ? "ftg.table.collapseAll" : "ftg.table.expandAll")}
        </ui.Button>
      ) : null}
    </>
  );
}
