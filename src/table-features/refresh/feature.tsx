import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t } = runtime;
  return (
    <ui.Button type="button" variant="outline" size="sm" disabled={runtime.fetching} onClick={() => runtime.refetch()}>
      {t("ftg.table.refresh")}
    </ui.Button>
  );
}
