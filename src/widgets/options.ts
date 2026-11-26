import { useEffect, useRef, useState } from "react";
import type { FieldDef, FieldView } from "../core/types";
import type { Option, OptionLoader, Translate } from "./types";

export type ColumnOptions = Record<string, { options: Option[]; loading: boolean }>;

/**
 * The choices of several fields at once: the columns of a line-items grid, or the cells of a
 * table row being edited. A data source is loaded once per column, not once per row.
 */
export function useColumnOptions(
  views: FieldView[],
  fields: Record<string, FieldDef>,
  dataSources: Record<string, OptionLoader> | undefined,
  t: Translate,
  active = true,
): ColumnOptions {
  // Read through a ref: a provider re-rendering with a new object must not reload the options.
  const sources = useRef(dataSources);
  sources.current = dataSources;
  const [loaded, setLoaded] = useState<Record<string, Option[]>>({});
  const wanted = views.filter((view) => view.dataSource).map((view) => `${view.name}=${view.dataSource}`).join(",");

  useEffect(() => {
    if (!active || wanted === "") return;
    let cancelled = false;
    for (const view of views) {
      if (!view.dataSource) continue;
      const name = view.dataSource;
      const source = sources.current?.[name];
      if (!source) {
        console.error(`ftg: data source "${name}" (field "${view.name}") is not registered. Pass it to <FtgProvider dataSources={{ "${name}": loader }}>.`);
        setLoaded((current) => ({ ...current, [name]: [] }));
        continue;
      }
      Promise.resolve(source({ field: view.name, values: {} }))
        .then((options) => !cancelled && setLoaded((current) => ({ ...current, [name]: options })))
        .catch(() => !cancelled && setLoaded((current) => ({ ...current, [name]: [] })));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, wanted]);

  const out: ColumnOptions = {};
  for (const view of views) {
    if (view.dataSource) out[view.name] = { options: loaded[view.dataSource] ?? [], loading: !(view.dataSource in loaded) };
    else if (view.choices) out[view.name] = { options: view.choices.map((choice) => ({ value: choice.value, label: t(choice.label) })), loading: false };
    else out[view.name] = { options: (fields[view.name]?.values ?? []).map((value) => ({ value, label: value })), loading: false };
  }
  return out;
}
