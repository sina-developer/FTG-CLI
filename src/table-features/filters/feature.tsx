import { FilterControl, isFiltered } from "../shared";
import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { table, ui, t, setState } = runtime;
  // A text filter of one column is offered by the column search when that feature is on.
  const shown = table.filters.filter((filter) => !(runtime.has("column-search") && filter.control === "text" && runtime.query.filters[filter.name]?.field));
  return (
    <>
      {shown.map((filter) => (
        <FilterControl key={filter.name} runtime={runtime} filter={filter} />
      ))}
      {isFiltered(runtime) ? (
        <ui.Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            setState({
              search: "",
              filters: Object.fromEntries(Object.keys(runtime.state.filters).map((name) => [name, ""])),
              columns: Object.fromEntries(Object.keys(runtime.state.columns).map((name) => [name, ""])),
            })
          }
        >
          {t("ftg.table.clearFilters")}
        </ui.Button>
      ) : null}
    </>
  );
}
