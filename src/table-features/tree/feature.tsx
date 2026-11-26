import type { TableFeatureProps } from "../types";

/** One button that opens every parent row, or closes them all when everything is open. */
export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t } = runtime;
  if (!runtime.openState) return null;
  return (
    <ui.Button type="button" variant="outline" size="sm" onClick={() => runtime.setAllOpen(runtime.openState !== "all")}>
      {t(runtime.openState === "all" ? "ftg.table.collapseAll" : "ftg.table.expandAll")}
    </ui.Button>
  );
}
