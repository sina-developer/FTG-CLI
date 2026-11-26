import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, selectedRows } = runtime;
  if (selectedRows.length === 0) return null;
  // Deleting needs a DELETE endpoint; without one the action is not offered.
  const actions = runtime.table.rowActions.filter((action) => action.bulk && (action.kind !== "delete" || runtime.query.remove));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted px-3 py-2 text-sm" role="status">
      <span>{t("ftg.table.selected", { count: selectedRows.length })}</span>
      {actions.map((action) => (
        <ui.Button key={action.id} type="button" size="sm" variant={action.destructive ? "destructive" : "outline"} onClick={() => runtime.runAction(action, selectedRows)}>
          {t(action.label)}
        </ui.Button>
      ))}
      <ui.Button type="button" size="sm" variant="ghost" onClick={() => runtime.clearSelection()}>
        {t("ftg.table.clearSelection")}
      </ui.Button>
    </div>
  );
}
