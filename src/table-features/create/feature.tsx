import type { TableFeatureProps } from "../types";

/**
 * The way to the form for a new record. It only goes there: the form is a page of the app, at
 * `options.to` (a URL template; `{name}` is filled from the table's `params`).
 */
export function Feature({ runtime, options }: TableFeatureProps) {
  const { ui, t, query } = runtime;
  const to = typeof options.to === "string" && options.to !== "" ? options.to : `${query.path}/new`;
  return (
    <ui.Button type="button" size="sm" onClick={() => runtime.open?.(to)} data-ftg-create>
      {t("ftg.table.new")}
    </ui.Button>
  );
}
