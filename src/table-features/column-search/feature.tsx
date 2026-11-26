import { useState } from "react";
import { DebouncedInput } from "../shared";
import type { TableFeatureProps, TableRuntime } from "../types";

type Target = { key: string; label: string };

/** Where a search can be aimed: everything, one column (in the browser), or one text filter of the API. */
function targets(runtime: TableRuntime): Target[] {
  const { t, query, inBrowser } = runtime;
  const list: Target[] = [];
  // "All columns" is the plain search box's job when that feature is on as well.
  if ((inBrowser || query.search) && !runtime.has("search")) list.push({ key: "all", label: t("ftg.table.allColumns") });
  if (inBrowser) {
    for (const column of runtime.columns) list.push({ key: `c:${column.name}`, label: t(column.header) });
  } else {
    for (const [param, filter] of Object.entries(query.filters)) {
      if (!filter.field || filter.type !== "string") continue;
      const column = runtime.allColumns.find((entry) => entry.name === filter.field);
      list.push({ key: `f:${param}`, label: column ? t(column.header) : param });
    }
  }
  return list;
}

function read(runtime: TableRuntime, key: string): string {
  const { state } = runtime;
  if (key === "all") return state.search;
  return (key.startsWith("c:") ? state.columns[key.slice(2)] : state.filters[key.slice(2)]) ?? "";
}

function patch(key: string, text: string) {
  if (key === "all") return { search: text };
  return key.startsWith("c:") ? { columns: { [key.slice(2)]: text } } : { filters: { [key.slice(2)]: text } };
}

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, setState } = runtime;
  const options = targets(runtime);
  const [chosen, setChosen] = useState(options[0]?.key ?? "all");
  if (options.length === 0) return null;
  // A search that is already running (from the URL, say) decides which column is shown as picked.
  const current = options.find((option) => read(runtime, option.key) !== "")?.key ?? (options.some((option) => option.key === chosen) ? chosen : (options[0] as Target).key);
  const label = options.find((option) => option.key === current)?.label ?? "";

  const choose = (next: string) => {
    // Picking another column moves the text there, so the search carries on.
    const text = read(runtime, current);
    setChosen(next);
    if (text !== "" && next !== current) {
      const cleared = patch(current, "");
      const moved = patch(next, text);
      setState({ ...cleared, ...moved, filters: { ...cleared.filters, ...moved.filters }, columns: { ...cleared.columns, ...moved.columns } });
    }
  };

  return (
    <div className="flex items-center gap-1" data-ftg-column-search>
      <ui.Select value={current} onValueChange={choose}>
        <ui.SelectTrigger className="h-8 w-auto min-w-32" aria-label={t("ftg.table.searchIn")}>
          <ui.SelectValue />
        </ui.SelectTrigger>
        <ui.SelectContent>
          {options.map((option) => (
            <ui.SelectItem key={option.key} value={option.key}>
              {option.label}
            </ui.SelectItem>
          ))}
        </ui.SelectContent>
      </ui.Select>
      <DebouncedInput
        runtime={runtime}
        value={read(runtime, current)}
        onChange={(text) => setState(patch(current, text))}
        label={current === "all" ? t("ftg.table.search") : t("ftg.table.columnSearch", { column: label })}
      />
    </div>
  );
}
