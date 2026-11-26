import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, batch } = runtime;
  if (!batch) return null;
  if (!batch.on) {
    return (
      <ui.Button type="button" variant="outline" size="sm" onClick={() => batch.start()}>
        {t("ftg.table.editRows")}
      </ui.Button>
    );
  }
  return (
    <>
      <span className="text-sm tabular-nums text-muted-foreground" data-ftg-batch-count>
        {t("ftg.table.batchChanged", { count: new Intl.NumberFormat(runtime.locale).format(batch.changed) })}
      </span>
      <ui.Button type="button" size="sm" disabled={batch.changed === 0 || batch.saving} onClick={() => batch.save()}>
        {t(batch.saving ? "ftg.table.batchSaving" : "ftg.table.batchSave")}
      </ui.Button>
      <ui.Button type="button" variant="ghost" size="sm" disabled={batch.saving} onClick={() => batch.discard()}>
        {t(batch.changed === 0 ? "ftg.table.batchDone" : "ftg.table.batchDiscard")}
      </ui.Button>
    </>
  );
}
