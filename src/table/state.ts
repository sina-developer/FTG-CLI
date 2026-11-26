import { parseAsInteger, parseAsString, useQueryStates } from "nuqs";
import { useCallback, useMemo, useState } from "react";
import type { TableDef } from "../core/table-types";
import type { TablePatch, TableViewState } from "../table-features/types";
import { defaultPivot, formatPivot } from "./pivot";

export type SetTableState = (patch: TablePatch) => void;

const enabled = (table: TableDef, feature: string) => table.features.some((entry) => entry.name === feature);

/** Columns that get their own search text: only when the table searches in the browser. */
function searchableColumns(table: TableDef): string[] {
  return table.query.pagination.style === "none" && enabled(table, "column-search") ? table.columns.map((column) => column.name) : [];
}

/** The column a table starts grouped by, when its `grouping` feature names one. */
function initialGroup(table: TableDef): string {
  const by = table.features.find((entry) => entry.name === "grouping")?.options?.by;
  return typeof by === "string" && table.columns.some((column) => column.name === by) ? by : "";
}

export function initialState(table: TableDef): TableViewState {
  return {
    page: 1,
    size: table.pageSize,
    sort: table.defaultSort ?? "",
    search: "",
    filters: Object.fromEntries(Object.keys(table.query.filters).map((name) => [name, ""])),
    columns: Object.fromEntries(searchableColumns(table).map((name) => [name, ""])),
    group: initialGroup(table),
    // A table can open as a pivot when its feature says so.
    pivot: initialPivot(table),
  };
}

function initialPivot(table: TableDef): string {
  const feature = table.features.find((entry) => entry.name === "pivot");
  const choice = feature?.options?.on === true ? defaultPivot(table) : undefined;
  return choice ? formatPivot(choice) : "";
}

/** Anything but a page change starts again from the first page. */
function withPageReset(patch: TablePatch): TablePatch {
  return "page" in patch ? patch : { ...patch, page: 1 };
}

/** View state kept in memory. For tables inside dialogs and anywhere the URL should not change. */
export function useLocalTableState(table: TableDef): [TableViewState, SetTableState] {
  const [state, setState] = useState(() => initialState(table));
  const update = useCallback<SetTableState>((patch) => {
    const next = withPageReset(patch);
    setState((current) => ({ ...current, ...next, filters: { ...current.filters, ...next.filters }, columns: { ...current.columns, ...next.columns } }));
  }, []);
  return [state, update];
}

const RESERVED = ["page", "size", "sort", "q", "group", "pivot"];

/**
 * View state kept in the URL, so a filtered, sorted page can be shared and the back button
 * works. `prefix` keeps two tables on one page apart.
 */
export function useUrlTableState(table: TableDef, prefix = ""): [TableViewState, SetTableState] {
  const defaults = useMemo(() => initialState(table), [table]);
  const filterNames = useMemo(() => Object.keys(defaults.filters), [defaults]);
  const columnNames = useMemo(() => Object.keys(defaults.columns), [defaults]);
  const parsers = useMemo(
    () => ({
      page: parseAsInteger.withDefault(1),
      size: parseAsInteger.withDefault(defaults.size),
      sort: parseAsString.withDefault(defaults.sort),
      q: parseAsString.withDefault(""),
      group: parseAsString.withDefault(defaults.group),
      pivot: parseAsString.withDefault(defaults.pivot),
      ...Object.fromEntries(filterNames.map((name) => [`f:${name}`, parseAsString.withDefault("")])),
      ...Object.fromEntries(columnNames.map((name) => [`c:${name}`, parseAsString.withDefault("")])),
    }),
    [defaults, filterNames, columnNames],
  );
  const urlKeys = useMemo(
    () => ({
      page: `${prefix}page`,
      size: `${prefix}size`,
      sort: `${prefix}sort`,
      q: `${prefix}q`,
      group: `${prefix}group`,
      pivot: `${prefix}pivot`,
      // A filter named like one of the table's own keys gets its own name in the URL.
      ...Object.fromEntries(filterNames.map((name) => [`f:${name}`, `${prefix}${RESERVED.includes(name) ? `filter.${name}` : name}`])),
      ...Object.fromEntries(columnNames.map((name) => [`c:${name}`, `${prefix}col.${name}`])),
    }),
    [prefix, filterNames, columnNames],
  );
  const [values, setValues] = useQueryStates(parsers, { history: "replace", urlKeys });

  const record = values as Record<string, unknown>;
  const state = useMemo<TableViewState>(
    () => ({
      page: Math.max(1, Number(record.page) || 1),
      size: table.pageSizes.includes(Number(record.size)) ? Number(record.size) : defaults.size,
      sort: String(record.sort ?? ""),
      search: String(record.q ?? ""),
      filters: Object.fromEntries(filterNames.map((name) => [name, String(record[`f:${name}`] ?? "")])),
      columns: Object.fromEntries(columnNames.map((name) => [name, String(record[`c:${name}`] ?? "")])),
      group: String(record.group ?? ""),
      pivot: String(record.pivot ?? ""),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(record), table, defaults],
  );

  const update = useCallback<SetTableState>(
    (patch) => {
      const next = withPageReset(patch);
      const changes: Record<string, unknown> = {};
      if (next.page !== undefined) changes.page = next.page;
      if (next.size !== undefined) changes.size = next.size;
      if (next.sort !== undefined) changes.sort = next.sort;
      if (next.search !== undefined) changes.q = next.search;
      if (next.group !== undefined) changes.group = next.group;
      if (next.pivot !== undefined) changes.pivot = next.pivot;
      for (const [name, value] of Object.entries(next.filters ?? {})) changes[`f:${name}`] = value;
      for (const [name, value] of Object.entries(next.columns ?? {})) changes[`c:${name}`] = value;
      void setValues(changes as never);
    },
    [setValues],
  );
  return [state, update];
}
