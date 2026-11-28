import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowSelectionFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type Updater,
} from "@tanstack/react-table";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { cellMetaByName } from "../cells/metas";
import { actionAllowed, allows, cellAllowed, columnAllowed, fieldDecision, recordCapabilities, rowActionAllowed, slotAllowed, surfaceAllowed, type AccessDef } from "../core/access";
import { initialValues } from "../core/form-values";
import type { ColumnView, RowAction, TableDef } from "../core/table-types";
import type { FieldDef, FieldView } from "../core/types";
import { tablePrimitives, type FtgTableUiContract, type FtgUiContract } from "../core/ui-contract";
import { decodeMessage, errorKeys } from "../core/zod";
import { SCHEMA_FORMAT } from "../core/version";
import { useFtg } from "../form/context";
import { useGuard, useScope, type Guard } from "../form/guard";
import { buildPayload, defaultValidationErrors, mapServerErrors } from "../form/submit";
import { useColumnOptions } from "../widgets/options";
import { tableFeatureMetaByName } from "../table-features/metas";
import type { TableFeatureSlot, TableRuntime } from "../table-features/types";
import { COUNT, defaultPivot, formatPivot, parsePivot, pivotColumns } from "./pivot";
import { defaultPreferences, isDefault, loadPreferences, savePreferences, type TablePreferences } from "./preferences";
import { buildRequestPath, canSort, getPath, processInBrowser, readRows, rowMatcher, rowSorter, sortParts, type Row, type TableQueryState } from "./query";
import { formatOpen, parseOpen } from "./state";
import { attachChildren, buildDisplay, buildForest, entryAt, filterForest, flattenForest, groupNested, measure, pivotRows, replaceRow, sortForest, summarize, type DisplayEntry, type FlatNode, type Group, type Summary } from "./rows";
import { useLocalTableState, useUrlTableState, type SetTableState } from "./state";

export type FtgTableProps = {
  table: TableDef;
  /** Path parameters of the list endpoint, when it has any. */
  params?: Record<string, string | number>;
  /**
   * Keep page, sort, search and filters in the URL (default), so a view can be shared and the
   * back button works. Needs a nuqs adapter above the table. Pass `false` for a table in a dialog.
   */
  urlState?: boolean;
  /** Prefix for the URL keys, to keep two tables on one page apart. */
  urlPrefix?: string;
  /** Shown instead of the table when the user may not see it. Default: nothing. */
  deniedFallback?: ReactNode;
  className?: string;
};

type Kit = FtgUiContract & FtgTableUiContract;

const features = tableFeatures({
  columnVisibilityFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnResizingFeature,
  rowSelectionFeature,
});
type Features = typeof features;

const SELECT = "__select";
const EXPAND = "__expand";
const ACTIONS = "__actions";
const noRows: Row[] = [];
const noViews: FieldView[] = [];
const noFields: Record<string, FieldDef> = {};
/** Row heights when scrolling virtually: every row must be the same height to know where it sits. */
const ROW_HEIGHT = { comfortable: 44, compact: 32 } as const;
const OVERSCAN = 8;
/** A grouped list with more rows than this starts with its groups closed, so they can be seen at a glance. */
const LONG_LIST = 500;
/** A table with more lines than this to draw at once draws only the ones in view. */
const WINDOW_AT = 200;

function apply<T>(updater: Updater<T>, current: T): T {
  return typeof updater === "function" ? (updater as (value: T) => T)(current) : updater;
}

/** Fills `{name}` in a URL template from the path parameters, then the row, then the row's ID. */
function rowPath(template: string, row: Row, rowId: string, params?: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => encodeURIComponent(String(params?.[name] ?? row[name] ?? row[rowId] ?? "")));
}

/** The field a column shows: its own name, or the first step of its path. */
const fieldOf = (column: ColumnView) => (column.path ?? column.name).split(".")[0] as string;

/**
 * The table as this user may see it: columns, filters, row actions and features they have no
 * permission for are taken out before anything is drawn, so nothing downstream can show them.
 */
function applyAccess(table: TableDef, guard: Guard): TableDef {
  const { access, can } = guard;
  if (!access) return table;
  return {
    ...table,
    columns: table.columns.filter((column) => columnAllowed(access, fieldOf(column), can)),
    // A field that cannot be seen cannot be filtered by either: a filter would reveal it.
    filters: table.filters.filter((filter) => columnAllowed(access, table.query.filters[filter.name]?.field ?? filter.name, can)),
    rowActions: table.rowActions.filter((action) => actionAllowed(access, action.id, can, action.kind === "delete" ? table.query.remove?.operationId : undefined)),
    features: table.features.filter(
      (feature) =>
        allows(access.actions?.[feature.name]?.use, can) &&
        // Editing in place saves through the update endpoint: no permission for it, no pencil.
        (feature.name !== "row-edit" || !table.edit || surfaceAllowed(access, table.edit.operation.id, can)) &&
        // The New button leads to the create form: no permission for that endpoint, no button.
        (feature.name !== "create" || !table.query.create || surfaceAllowed(access, table.query.create.operationId, can)) &&
        // A details panel the app supplies under a name can have a rule of its own.
        (feature.name !== "row-expand" || typeof feature.options?.slot !== "string" || slotAllowed(access, feature.options.slot, can)),
    ),
  };
}

type GuardedProps = FtgTableProps & { access?: AccessDef; can: Guard["can"] };

export function FtgTable(props: FtgTableProps) {
  const guard = useGuard(props.table.model.entity);
  const { t } = useFtg();
  const scope = useScope();
  const queryClient = useQueryClient();
  const scoped = useRef(scope);
  useEffect(() => {
    const before = scoped.current;
    if (before === scope) return;
    scoped.current = scope;
    // What was fetched for the previous user is cancelled and thrown away, not kept for when they come back.
    const old = { predicate: (entry: { queryKey: readonly unknown[] }) => entry.queryKey[0] === "ftg" && entry.queryKey[1] === before };
    void queryClient.cancelQueries(old);
    queryClient.removeQueries(old);
  }, [scope, queryClient]);
  const table = useMemo(() => applyAccess(props.table, guard), [props.table, guard.access, guard.can]);
  if (guard.access && guard.status === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("ftg.table.loading")}
      </p>
    );
  }
  // Not known, not configured or not allowed: all three are "no".
  if (guard.access && (guard.status !== "ready" || !surfaceAllowed(guard.access, props.table.query.id, guard.can))) return <>{props.deniedFallback ?? null}</>;
  const guarded = { ...props, table, access: guard.access, can: guard.can };
  // When permissions change which columns exist, the table starts over, so the remembered layout is fitted to them again.
  // It starts over for another user too: what was selected, typed or opened belongs to the one before.
  const shape = `${scope}|${table.columns.map((column) => column.name).join(",")}`;
  return props.urlState === false ? <LocalStateTable key={shape} {...guarded} /> : <UrlStateTable key={shape} {...guarded} />;
}

function UrlStateTable(props: GuardedProps) {
  const [state, setState] = useUrlTableState(props.table, props.urlPrefix);
  return <TableView {...props} state={state} setState={setState} />;
}

function LocalStateTable(props: GuardedProps) {
  const [state, setState] = useLocalTableState(props.table);
  return <TableView {...props} state={state} setState={setState} />;
}

/** A row being edited in place: what is typed so far, and what stops it from being saved. */
type RowDraft = {
  id: string;
  original: Row;
  /** Form values: the row through the endpoint's `toForm`, then whatever was typed. */
  values: Record<string, unknown>;
  /** Error per request field. */
  errors: Record<string, string>;
  saving: boolean;
  /** Fields this user may not change on this row. They are shown as they are and not sent. */
  locked: ReadonlySet<string>;
  /** Why the row as a whole could not be saved (someone else changed it, the request failed). */
  rowError?: string;
};

function TableView({ table, params, className, state, setState, access, can }: GuardedProps & { state: TableQueryState; setState: SetTableState }) {
  const { ui: baseUi, t, apis, cells, tableFeatures: featureComponents, actions, rowDetails, navigate, locale, widgets, widgetMeta, dataSources, transforms } = useFtg();
  const missing = tablePrimitives.filter((name) => !baseUi[name]);
  if (missing.length > 0) {
    throw new Error(`ftg: tables need these components in ftg.ui.ts: ${missing.join(", ")}. Run \`ftg generate table\` again, or add them to the \`ui\` object by hand.`);
  }
  if (table.format > SCHEMA_FORMAT) {
    console.error(`ftg: table "${table.id}" uses schema format ${table.format}; this ftg supports up to ${SCHEMA_FORMAT}. Upgrade ftg.`);
  }
  const ui = baseUi as Kit;
  const query = table.query;
  const api = apis[query.api];
  const queryClient = useQueryClient();
  const inBrowser = query.pagination.style === "none";
  const enabled = useMemo(() => new Set(table.features.map((feature) => feature.name)), [table.features]);
  const has = (feature: string) => enabled.has(feature);
  const virtual = has("virtual-scroll");
  // A paged API under virtual scrolling is loaded page after page as the user scrolls.
  const infinite = virtual && !inBrowser;
  // A list the browser has in full is cut into pages only when the table has a pager; without one every row is shown.
  const pagesInBrowser = inBrowser && !virtual && enabled.has("pagination");
  const selectable = has("row-selection");
  const optionsOf = (name: string): Record<string, unknown> => table.features.find((feature) => feature.name === name)?.options ?? {};
  const treeOn = has("tree");
  const treeOptions = optionsOf("tree");
  const treeChildren = typeof treeOptions.children === "string" ? treeOptions.children : undefined;
  const treeParent = typeof treeOptions.parent === "string" ? treeOptions.parent : undefined;
  // Children that are not in the list come from here when their parent is opened (a URL template filled from the row).
  const treeLoad = typeof treeOptions.load === "string" && treeOptions.load !== "" ? treeOptions.load : undefined;
  const treeHas = typeof treeOptions.hasChildren === "string" ? treeOptions.hasChildren : undefined;
  /** What was loaded that way, by the parent's ID. */
  const [fetched, setFetched] = useState<Record<string, Row[] | "loading">>({});
  const expandable = has("row-expand");
  const expandOptions = optionsOf("row-expand");
  const totalsOn = has("totals");
  // Editing in place needs the feature and the endpoint description the generator writes with it.
  const batchFeature = has("batch-edit");
  const edit = has("row-edit") || batchFeature ? table.edit : undefined;
  /** The pencil that edits one row. */
  const rowEdit = has("row-edit") && Boolean(edit);
  const totalsOf = optionsOf("totals").of;
  // Grouping needs every row: groups made from one page of a paged API would be wrong.
  const groupableColumns = useMemo(
    () => (enabled.has("grouping") && inBrowser && !treeOn ? table.columns.filter((column) => column.groupable) : []),
    [enabled, inBrowser, treeOn, table.columns],
  );

  // ---- data
  const fetchPath = async (path: string) => {
    if (!api) throw new Error(`ftg: no API client named "${query.api}". Pass <FtgProvider apis={{ ${query.api}: { request } }}>.`);
    const response = await api.request({ method: "GET", path });
    if (response.status < 200 || response.status >= 300) throw new Error(`Request failed with status ${response.status}`);
    return response.data;
  };
  const requestPath = buildRequestPath(query, state, params);
  const firstPagePath = buildRequestPath(query, { ...state, page: 1 }, params);
  // The scope is part of every key, so rows fetched for one user are never shown to another.
  const scope = useScope();
  const baseKey = ["ftg", scope, query.api, query.entity, "list", query.id];
  const single = useQuery({ queryKey: [...baseKey, requestPath], queryFn: () => fetchPath(requestPath), placeholderData: keepPreviousData, enabled: !infinite });
  const many = useInfiniteQuery({
    queryKey: [...baseKey, "scroll", firstPagePath],
    queryFn: ({ pageParam }) => fetchPath(buildRequestPath(query, { ...state, page: pageParam }, params)),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => {
      const page = readRows(query, last);
      const loaded = (pages as unknown[]).reduce<number>((count, entry) => count + readRows(query, entry).rows.length, 0);
      if (page.total !== undefined) return loaded < page.total ? pages.length + 1 : undefined;
      return page.rows.length >= state.size ? pages.length + 1 : undefined;
    },
    enabled: infinite,
  });

  // One column, or several separated by commas: each group is then split again by the next.
  const groupNames = [...new Set(state.group.split(","))].filter((name) => groupableColumns.some((column) => column.name === name)).join(",");
  const groupColumns = useMemo(() => (groupNames === "" ? [] : groupNames.split(",").map((name) => groupableColumns.find((column) => column.name === name) as ColumnView)), [groupNames, groupableColumns]);
  const groupColumn = groupColumns[0];
  // A pivot, like grouping, needs every row; and it summarizes a flat list.
  const pivotFeature = enabled.has("pivot") && inBrowser && !treeOn;
  const pivotDimensions = useMemo(() => (pivotFeature ? table.columns.filter((column) => column.groupable) : []), [pivotFeature, table.columns]);
  const pivotMeasures = useMemo(() => (pivotFeature ? table.columns.filter((column) => column.aggregate) : []), [pivotFeature, table.columns]);
  const pivotChoice = (() => {
    const wanted = pivotFeature ? parsePivot(state.pivot) : undefined;
    const sideOf = (names: string) => pivotColumns(names).map((name) => pivotDimensions.find((column) => column.name === name));
    const down = wanted ? sideOf(wanted.rows) : [];
    const across = wanted ? sideOf(wanted.columns) : [];
    const measure = wanted ? pivotMeasures.find((column) => column.name === wanted.value) : undefined;
    // What a link names but the table (or this user) does not have shows the plain table. A column cannot be on both sides.
    if (!wanted || down.length === 0 || across.length === 0 || [...down, ...across].some((column) => !column) || down.some((column) => across.includes(column)) || (wanted.value !== COUNT && !measure)) return undefined;
    return { rows: down as ColumnView[], columns: across as ColumnView[], measure, key: `${wanted.rows}~${wanted.columns}` };
  })();
  type Loaded = {
    /** The rows the table holds, in drawing order; rows of closed groups and parents included. */
    rows: Row[];
    total?: number;
    /** Every loaded row that matches the search and filters. */
    matching: Row[];
    /** Paged items on this page: top-level rows in a tree. */
    pageRows: number;
    nodes?: FlatNode[];
    matchingNodes?: FlatNode[];
    groups?: Group[];
  };
  const loaded = useMemo((): Loaded => {
    let source: Row[];
    let total: number | undefined;
    if (infinite) {
      const pages = many.data?.pages ?? [];
      source = pages.flatMap((page) => readRows(query, page).rows);
      total = pages.length > 0 ? readRows(query, pages[pages.length - 1]).total : undefined;
    } else {
      const read = readRows(query, single.data);
      source = read.rows;
      total = read.total;
    }
    if (treeOn) {
      let forest = buildForest(attachChildren(source, { children: treeChildren, parent: treeParent }, query.rowId, fetched), { children: treeChildren, parent: treeParent }, query.rowId);
      let matchingNodes: FlatNode[] | undefined;
      if (inBrowser) {
        // A parent stays when anything under it matches; each level is sorted among itself.
        const match = rowMatcher(table, state);
        if (match) forest = filterForest(forest, match);
        const order = rowSorter(table, state);
        if (order) forest = sortForest(forest, order);
        total = forest.length;
        matchingNodes = flattenForest(forest);
        // Pages count top-level rows; a parent brings everything under it along.
        if (pagesInBrowser) forest = forest.slice((state.page - 1) * state.size, state.page * state.size);
      }
      const nodes = matchingNodes && !pagesInBrowser ? matchingNodes : flattenForest(forest);
      const all = matchingNodes ?? nodes;
      return { rows: nodes.length > 0 ? nodes.map((node) => node.row) : noRows, total, nodes, matchingNodes: all, matching: all.map((node) => node.row), pageRows: forest.length };
    }
    if (inBrowser) {
      const processed = processInBrowser(table, source, state, pagesInBrowser && !groupColumn);
      if (groupColumn) {
        const sort = sortParts(state.sort);
        const groups = groupNested(processed.all, groupColumns, (column) => sort?.field === column.name && sort.direction === "desc");
        const ordered = groups.flatMap((group) => (group.leaf === false ? [] : group.rows));
        return { rows: ordered.length > 0 ? ordered : noRows, total: processed.total, matching: processed.all, pageRows: ordered.length, groups };
      }
      return { rows: processed.rows.length > 0 ? processed.rows : noRows, total: processed.total, matching: processed.all, pageRows: processed.rows.length };
    }
    const list = source.length > 0 ? source : noRows;
    return { rows: list, total, matching: list, pageRows: list.length };
  }, [infinite, inBrowser, pagesInBrowser, treeOn, treeChildren, treeParent, fetched, groupColumns, many.data, single.data, query, table, state]);
  const { rows, total } = loaded;
  const pivotKey = pivotChoice?.key;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pivot = useMemo(() => (pivotChoice ? pivotRows(loaded.matching, pivotChoice.rows, pivotChoice.columns) : undefined), [loaded.matching, pivotKey]);
  const ids = useMemo(() => rows.map((row, index) => String(row[query.rowId] ?? index)), [rows, query.rowId]);
  const loading = infinite ? many.isPending : single.isPending;
  const fetching = infinite ? many.isFetching : single.isFetching;
  const failed = infinite ? many.isError : single.isError;
  const stale = !infinite && single.isPlaceholderData;
  const refetch = () => void (infinite ? many.refetch() : single.refetch());

  // ---- the user's own layout, remembered per table
  const [layout, setLayout] = useState<TablePreferences>(() => loadPreferences(table));
  useEffect(() => savePreferences(table, layout), [table, layout]);
  const [selection, setSelection] = useState<Record<string, true>>({});
  // A selection belongs to the rows on screen: another page or filter starts with none.
  useEffect(() => setSelection({}), [requestPath]);

  const columnByName = useMemo(() => new Map(table.columns.map((column) => [column.name, column])), [table.columns]);
  const hasActions = table.rowActions.length > 0 || Boolean(edit);
  // Room for the pencil beside the menu, or for save and cancel.
  const actionsWidth = edit ? 88 : 56;
  const canHide = has("view");
  const canResize = has("column-resize");
  const columns = useMemo<ColumnDef<Features, Row>[]>(
    () => [
      ...(selectable ? [{ id: SELECT, size: 44, minSize: 44, maxSize: 44, enableHiding: false, enableResizing: false } as ColumnDef<Features, Row>] : []),
      ...(expandable ? [{ id: EXPAND, size: 40, minSize: 40, maxSize: 40, enableHiding: false, enableResizing: false } as ColumnDef<Features, Row>] : []),
      ...table.columns.map(
        (column): ColumnDef<Features, Row> => ({
          id: column.name,
          accessorFn: (row: Row) => getPath(row, column.path ?? column.name),
          size: column.width ?? cellMetaByName[column.cell]?.width ?? 180,
          minSize: 64,
          maxSize: 900,
          enableHiding: canHide,
          enableResizing: canResize,
        }),
      ),
      ...(hasActions ? [{ id: ACTIONS, size: actionsWidth, minSize: actionsWidth, maxSize: actionsWidth, enableHiding: false, enableResizing: false } as ColumnDef<Features, Row>] : []),
    ],
    [table.columns, selectable, expandable, hasActions, actionsWidth, canHide, canResize],
  );

  const container = useRef<HTMLDivElement>(null);
  const [direction, setDirection] = useState<"ltr" | "rtl">("ltr");
  useEffect(() => {
    if (container.current) setDirection(getComputedStyle(container.current).direction === "rtl" ? "rtl" : "ltr");
  });

  // The table library compares these by identity: build them only when the layout or selection changes.
  const tableState = useMemo(
    () => ({
      columnVisibility: Object.fromEntries(layout.hidden.map((name) => [name, false])),
      columnOrder: [SELECT, EXPAND, ...layout.order, ACTIONS],
      columnSizing: layout.widths,
      columnPinning: { start: [...(selectable ? [SELECT] : []), ...(expandable ? [EXPAND] : []), ...layout.pinned], end: hasActions ? [ACTIONS] : [] },
      rowSelection: selection,
    }),
    [layout, selection, selectable, expandable, hasActions],
  );

  const instance = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row: Row, index: number) => String(row[query.rowId] ?? index),
    columnResizeMode: "onChange",
    columnResizeDirection: direction,
    enableRowSelection: selectable,
    state: tableState,
    onColumnVisibilityChange: (updater) =>
      setLayout((current) => {
        const next = apply(updater, Object.fromEntries(current.hidden.map((name) => [name, false])));
        return { ...current, hidden: Object.keys(next).filter((name) => next[name] === false) };
      }),
    onColumnOrderChange: (updater) => setLayout((current) => ({ ...current, order: apply(updater, current.order).filter((name) => columnByName.has(name)) })),
    onColumnSizingChange: (updater) =>
      setLayout((current) => {
        const next = apply(updater, current.widths);
        return { ...current, widths: Object.fromEntries(Object.entries(next).filter(([name]) => columnByName.has(name))) };
      }),
    onColumnPinningChange: (updater) =>
      setLayout((current) => {
        const next = apply(updater, { start: current.pinned, end: [] as string[] });
        return { ...current, pinned: next.start.filter((name) => columnByName.has(name)) };
      }),
    onRowSelectionChange: (updater) => setSelection((current) => apply(updater, current)),
  });

  // ---- actions
  const [pendingDelete, setPendingDelete] = useState<Row[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string>();
  const selectedRows = useMemo(() => rows.filter((row, index) => selection[String(row[query.rowId] ?? index)]), [rows, selection, query.rowId]);

  /** An action waiting for the user to say yes. */
  const [pendingAction, setPendingAction] = useState<{ action: RowAction; rows: Row[] } | null>(null);
  const perform = (action: RowAction, targets: Row[]) => {
    if (action.kind === "navigate" && action.to && targets[0]) navigate(rowPath(action.to, targets[0], query.rowId, params));
    else if (action.kind === "custom") {
      const handler = actions[action.id];
      if (!handler) {
        console.error(`ftg: row action "${action.id}" has no handler. Pass <FtgProvider actions={{ "${action.id}": handler }}>.`);
        return;
      }
      void (async () => {
        try {
          await handler(targets);
          // The action may have changed the rows: every list of this entity is loaded again.
          setSelection({});
          await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
        } catch (error) {
          console.error(error);
          setNotice(t("ftg.table.actionFailed", { action: t(action.label) }));
        }
      })();
    }
  };
  const runAction = (action: RowAction, selected: Row[]) => {
    setNotice(undefined);
    // An action applies only to the rows that allow it.
    const targets = selected.filter((row) => rowActionAllowed(access, action.id, row));
    if (targets.length === 0) return;
    if (action.kind === "delete") setPendingDelete(targets);
    // An action that asks first waits for the answer.
    else if (action.confirm) setPendingAction({ action, rows: targets });
    else perform(action, targets);
  };

  const confirmDelete = async () => {
    if (!pendingDelete || !query.remove || !api) return;
    setDeleting(true);
    let failures = 0;
    for (const row of pendingDelete) {
      try {
        const response = await api.request({ method: "DELETE", path: rowPath(query.remove.path, row, query.rowId, params) });
        if (response.status < 200 || response.status >= 300) failures += 1;
      } catch {
        failures += 1;
      }
    }
    setDeleting(false);
    setPendingDelete(null);
    setSelection({});
    if (failures > 0) setNotice(t("ftg.table.deleteFailed", { count: failures }));
    // Every list of this entity is now out of date.
    await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
  };

  // ---- editing a row in place
  const editPrefix = useId();
  const [editing, setEditing] = useState<RowDraft | null>(null);
  const editViews = edit?.fields ?? noViews;
  const editFields = edit?.operation.write.fields ?? noFields;
  // Editing many rows at once: every row is inputs, and only the rows that were changed are kept as drafts.
  const [batchOn, setBatchOn] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [batchSaving, setBatchSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  /** The row being edited was changed by someone else: the user is asked whose version stays. */
  const [conflict, setConflict] = useState(false);
  const editOptions = useColumnOptions(editViews, editFields, dataSources, t, editing !== null || batchOn);
  const registry = useMemo(() => ({ widgets, dataSources, metas: widgetMeta }), [widgets, dataSources, widgetMeta]);
  /** The request field a column edits: the one of the same name, or the ID behind a reference it shows. */
  const editViewByColumn = useMemo(() => {
    const map = new Map<string, FieldView>();
    for (const column of table.columns) {
      const root = fieldOf(column);
      const view = editViews.find((entry) => (entry.name === column.name && !column.path) || editFields[entry.name]?.relation?.readField === root) ?? editViews.find((entry) => entry.name === root && !editFields[entry.name]?.relation);
      if (view && !widgetMeta[view.widget]?.hidden) map.set(column.name, view);
    }
    return map;
  }, [table.columns, editViews, editFields]);
  const startEdit = (original: Row, id: string) => {
    if (!edit) return;
    const locked = new Set(editViews.filter((view) => fieldDecision(access, view.name, "edit", can, original) !== "enabled").map((view) => view.name));
    setNotice(undefined);
    setEditing({ id, original, values: initialValues(editViews, edit.operation, original, transforms, widgetMeta), errors: {}, saving: false, locked });
  };
  /** A row as it is before anyone typed: its form values, and what this user may not change. */
  const untouched = useMemo(() => new WeakMap<Row, RowDraft | null>(), [edit, access, can, transforms]);
  const baseDraft = (original: Row, id: string): RowDraft | undefined => {
    if (!edit) return undefined;
    let draft = untouched.get(original);
    if (draft === undefined) {
      // A row that refuses changes is not offered for editing at all.
      draft =
        recordCapabilities(access, original)?.update === false
          ? null
          : {
              id,
              original,
              values: initialValues(editViews, edit.operation, original, transforms, widgetMeta),
              errors: {},
              saving: false,
              locked: new Set(editViews.filter((view) => fieldDecision(access, view.name, "edit", can, original) !== "enabled").map((view) => view.name)),
            };
      untouched.set(original, draft);
    }
    return draft ?? undefined;
  };
  const same = (a: unknown, b: unknown) => Object.is(a, b) || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  /** One typed value. In batch mode a row whose values are back to what they were is no longer a change. */
  const changeCell = (draft: RowDraft, name: string, value: unknown) => {
    if (editing && editing.id === draft.id) {
      setEditing((current) => {
        if (!current) return current;
        const { [name]: _fixed, ...errors } = current.errors;
        return { ...current, values: { ...current.values, [name]: value }, errors };
      });
      return;
    }
    setDrafts((current) => {
      const before = current[draft.id] ?? draft;
      const { [name]: _fixed, ...errors } = before.errors;
      const next: RowDraft = { ...before, values: { ...before.values, [name]: value }, errors, rowError: undefined };
      const start = baseDraft(draft.original, draft.id);
      const { [draft.id]: _row, ...others } = current;
      return start && same(next.values, start.values) ? others : { ...others, [draft.id]: next };
    });
  };
  const editIdOf = (rowId: string, name: string) => (batchOn ? `${editPrefix}-${rowId}-${name}` : `${editPrefix}-${name}`);
  /** Sends one draft. Returns the saved row, or what went wrong. */
  const sendDraft = async (draft: RowDraft, payload: Record<string, unknown>): Promise<{ saved: true } | { saved: false; fields: Record<string, string>; message?: string; conflict?: boolean }> => {
    if (!edit || !api) return { saved: false, fields: {}, message: t("ftg.form.submitFailed") };
    const operation = edit.operation;
    try {
      const response = await api.request({ method: operation.method, path: rowPath(operation.path, draft.original, query.rowId, params), body: payload });
      if (response.status >= 200 && response.status < 300) {
        const updated = response.data;
        if (updated !== null && typeof updated === "object" && String((updated as Row)[query.rowId]) === draft.id) {
          queryClient.setQueriesData({ queryKey: baseKey }, (old: unknown) => replaceRow(query.response, query.rowId, old, updated as Row, treeChildren));
        }
        return { saved: true };
      }
      const convention = api.conventions?.validationErrors ?? defaultValidationErrors;
      const statuses = operation.validationErrorStatus ?? convention.status;
      if (statuses.includes(response.status) || convention.status.includes(response.status)) {
        const mapped = mapServerErrors(response.data, convention, editViews.map((view) => view.name));
        return { saved: false, fields: mapped.fields, message: mapped.form.join(" ") || (Object.keys(mapped.fields).length === 0 ? t("ftg.form.submitFailed") : undefined) };
      }
      // Someone else saved this row in the meantime: the user decides whose version stays.
      if (response.status === 409 || response.status === 412) return { saved: false, fields: {}, message: t("ftg.table.conflict"), conflict: true };
      return { saved: false, fields: {}, message: t("ftg.form.submitFailed") };
    } catch (error) {
      console.error(error);
      return { saved: false, fields: {}, message: t("ftg.form.submitFailed") };
    }
  };
  const checkDraft = (draft: RowDraft) => {
    // With a PATCH endpoint only the cells that differ from the row are sent.
    const checked = buildPayload((edit as NonNullable<typeof edit>).operation, undefined, draft.values, transforms, draft.locked, baseDraft(draft.original, draft.id)?.values);
    const found: Record<string, string> = Object.fromEntries(Object.entries(checked.errors).map(([name, error]) => [name, error.message]));
    for (const name of Object.keys(checked.nested)) found[name] ??= errorKeys.invalid;
    return { payload: checked.payload, errors: found, unchanged: checked.unchanged };
  };
  /** Checks every changed row. Nothing is sent while any of them has a problem; otherwise the changes are shown for a last look. */
  const reviewBatch = () => {
    if (!edit) return;
    const checked = Object.values(drafts).map((draft) => ({ draft, ...checkDraft(draft) }));
    const invalid = checked.filter((entry) => Object.keys(entry.errors).length > 0);
    if (invalid.length > 0) {
      setDrafts((current) => {
        const next = { ...current };
        for (const entry of invalid) if (next[entry.draft.id]) next[entry.draft.id] = { ...(next[entry.draft.id] as RowDraft), errors: entry.errors };
        return next;
      });
      setNotice(t("ftg.table.batchFix"));
      return;
    }
    setNotice(undefined);
    setReviewing(true);
  };
  /**
   * Saves every changed row in one request, through the endpoint the API has for that. The API
   * takes all of them or none; errors it reports per row (`items.2.price`) go to that row's cells.
   */
  const sendBatch = async (list: RowDraft[]): Promise<{ saved: number; failed: Record<string, RowDraft> }> => {
    const bulk = query.bulkUpdate as NonNullable<typeof query.bulkUpdate>;
    const everyRow = (message: string) => ({ saved: 0, failed: Object.fromEntries(list.map((draft) => [draft.id, { ...draft, rowError: message }])) });
    if (!edit || !api) return everyRow(t("ftg.form.submitFailed"));
    const items = list.map((draft) => ({ ...checkDraft(draft).payload, [query.rowId]: draft.original[query.rowId] }));
    try {
      const response = await api.request({ method: bulk.method, path: rowPath(bulk.path, {}, query.rowId, params), body: bulk.itemsPath === "" ? items : { [bulk.itemsPath]: items } });
      if (response.status >= 200 && response.status < 300) return { saved: list.length, failed: {} };
      const convention = api.conventions?.validationErrors ?? defaultValidationErrors;
      const entries = convention.errorsPath.split(".").reduce<unknown>((node, part) => (node !== null && typeof node === "object" ? (node as Row)[part] : undefined), response.data);
      const failed: Record<string, RowDraft> = {};
      for (const entry of Array.isArray(entries) ? entries : []) {
        if (entry === null || typeof entry !== "object") continue;
        // "items.2.price", "items[2].price" and "2.price" all name the price of the third row sent.
        const at = /(?:^|\.)(\d+)\.([^.]+)$/.exec(String((entry as Row)[convention.fieldKey] ?? "").replace(/\[(\d+)\]/g, ".$1"));
        const draft = at ? list[Number(at[1])] : undefined;
        const message = String((entry as Row)[convention.messageKey] ?? "");
        if (!draft || !at || !message) continue;
        const before = failed[draft.id] ?? draft;
        failed[draft.id] = { ...before, errors: { ...before.errors, [at[2] as string]: message } };
      }
      // Nothing was saved: rows without an error of their own stay marked too, with the reason.
      const reason = t(Object.keys(failed).length > 0 ? "ftg.table.batchNoneSaved" : response.status === 409 || response.status === 412 ? "ftg.table.conflict" : "ftg.form.submitFailed");
      for (const draft of list) failed[draft.id] ??= { ...draft, rowError: reason };
      return { saved: 0, failed };
    } catch (error) {
      console.error(error);
      return everyRow(t("ftg.form.submitFailed"));
    }
  };
  /** Saves the changed rows: in one request when the API has an endpoint for that, one after another otherwise. A row that fails stays as it was typed, with the reason. */
  const commitBatch = async () => {
    setReviewing(false);
    setBatchSaving(true);
    let failed: Record<string, RowDraft> = {};
    let saved = 0;
    if (query.bulkUpdate) ({ saved, failed } = await sendBatch(Object.values(drafts)));
    else {
      for (const draft of Object.values(drafts)) {
        const result = await sendDraft(draft, checkDraft(draft).payload);
        if (result.saved) saved += 1;
        else failed[draft.id] = { ...draft, errors: result.fields, rowError: result.message };
      }
    }
    setBatchSaving(false);
    setDrafts(failed);
    const failures = Object.keys(failed).length;
    if (failures === 0) setBatchOn(false);
    setNotice(failures > 0 ? t("ftg.table.batchPartial", { saved, failed: failures }) : undefined);
    await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
  };
  const shownError = (message: string) => {
    const decoded = decodeMessage(message);
    return t(decoded.key, decoded.params);
  };
  /** Puts errors on their cells. An error on a field with no cell on screen is said above the table, with the field's name. */
  const showEditErrors = (draft: RowDraft, fields: Record<string, string>, form: string[] = []) => {
    const onScreen = new Set(instance.getVisibleLeafColumns().map((leaf) => editViewByColumn.get(leaf.id)?.name).filter((name): name is string => Boolean(name) && !draft.locked.has(name as string)));
    const elsewhere = Object.entries(fields)
      .filter(([name]) => !onScreen.has(name))
      .map(([name, message]) => `${t(editViews.find((view) => view.name === name)?.label ?? name)}: ${shownError(message)}`);
    setEditing((current) => (current ? { ...current, saving: false, errors: fields } : current));
    const said = [...form, ...elsewhere];
    setNotice(said.length > 0 ? said.join(" ") : undefined);
    const first = Object.keys(fields).find((name) => onScreen.has(name));
    if (first) setTimeout(() => document.getElementById(`${editPrefix}-${first}`)?.focus(), 0);
  };
  const saveEdit = async () => {
    const draft = editing;
    if (!draft || !edit || draft.saving) return;
    if (!api) {
      console.error(`ftg: no API client named "${query.api}". Pass <FtgProvider apis={{ ${query.api}: { request } }}>.`);
      return;
    }
    // The same check a form runs: the Model decides what is valid.
    const checked = checkDraft(draft);
    const found = checked.errors;
    if (Object.keys(found).length > 0) {
      showEditErrors(draft, found);
      return;
    }
    setNotice(undefined);
    if (checked.unchanged) {
      // Nothing was changed: there is nothing to save.
      setEditing(null);
      return;
    }
    setEditing((current) => (current ? { ...current, saving: true, errors: {} } : current));
    // The saved row is shown at once; the list is loaded again right after.
    const result = await sendDraft(draft, checked.payload);
    if (result.saved) {
      setEditing(null);
      await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
      return;
    }
    // What the server refuses lands on its cell. Anything else is said above the table, and the typed values stay.
    if (Object.keys(result.fields).length > 0) showEditErrors(draft, result.fields, result.message ? [result.message] : []);
    else {
      setNotice(result.message);
      setConflict(result.conflict === true);
      setEditing((current) => (current ? { ...current, saving: false } : current));
    }
  };
  /** After a conflict: drop what was typed and show the row as it is now. */
  const reloadConflict = async () => {
    setConflict(false);
    setNotice(undefined);
    setEditing(null);
    await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
  };
  /** After a conflict: read the row as it is now, put what was typed on top of it, and save that. */
  const overwriteConflict = async () => {
    const draft = editing;
    const read = edit?.operation.readOperation;
    if (!draft || !edit || !api || !read) return;
    setEditing((current) => (current ? { ...current, saving: true } : current));
    try {
      const response = await api.request({ method: "GET", path: rowPath(read.path, draft.original, query.rowId, params) });
      if (response.status < 200 || response.status >= 300 || response.data === null || typeof response.data !== "object") throw new Error(`Request failed with status ${response.status}`);
      const latest = response.data as Row;
      const before = baseDraft(draft.original, draft.id)?.values ?? {};
      const now = initialValues(editViews, edit.operation, latest, transforms, widgetMeta);
      // What this user typed wins; everything else, the version it is saved against included, is the latest.
      const mine = Object.fromEntries(Object.entries(draft.values).filter(([name, value]) => !same(value, before[name])));
      const values = { ...now, ...mine };
      const checked = buildPayload(edit.operation, undefined, values, transforms, draft.locked, now);
      const result = await sendDraft({ ...draft, original: latest, values }, checked.payload);
      if (result.saved) {
        setConflict(false);
        setNotice(undefined);
        setEditing(null);
        await queryClient.invalidateQueries({ queryKey: ["ftg", scope, query.api, query.entity] });
        return;
      }
      setNotice(result.message);
      setConflict(result.conflict === true);
      setEditing((current) => (current ? { ...current, original: latest, values, saving: false, errors: result.fields } : current));
    } catch (error) {
      console.error(error);
      setNotice(t("ftg.form.submitFailed"));
      setEditing((current) => (current ? { ...current, saving: false } : current));
    }
  };

  // ---- leaving with unsaved changes
  const unsaved = Object.keys(drafts).length > 0 || Boolean(editing && !same(editing.values, baseDraft(editing.original, editing.id)?.values));
  useEffect(() => {
    if (!unsaved) return;
    // The browser asks before the page is closed or reloaded with typed changes that were not saved.
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // ---- arrow keys between the cells being edited
  const moveBetweenCells = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(editing || batchOn) || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { key } = event;
    if (key !== "ArrowUp" && key !== "ArrowDown" && key !== "ArrowLeft" && key !== "ArrowRight") return;
    const target = event.target as HTMLElement;
    const cell = target.closest("td");
    const line = cell?.parentElement;
    if (!cell || !line) return;
    // In a box of text the arrows belong to the text until the caret is at its edge. Anywhere else (a dropdown,
    // a date) they belong to the control: Alt with an arrow always moves.
    const text = target instanceof HTMLInputElement && ["text", "search", "email", "tel", "url"].includes(target.type);
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    if (!event.altKey) {
      if (!text) return;
      if (!vertical) {
        const box = target as HTMLInputElement;
        const forward = (key === "ArrowRight") !== (direction === "rtl");
        if (box.selectionStart !== box.selectionEnd || box.selectionStart !== (forward ? box.value.length : 0)) return;
      }
    }
    const control = (within: Element | null | undefined) => within?.querySelector<HTMLElement>('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button[role="combobox"]:not([disabled])') ?? undefined;
    let next: HTMLElement | undefined;
    if (vertical) {
      const index = [...line.children].indexOf(cell);
      for (let other = key === "ArrowDown" ? line.nextElementSibling : line.previousElementSibling; other && !next; other = key === "ArrowDown" ? other.nextElementSibling : other.previousElementSibling) next = control(other.children[index]);
    } else {
      const forward = (key === "ArrowRight") !== (direction === "rtl");
      for (let other = forward ? cell.nextElementSibling : cell.previousElementSibling; other && !next; other = forward ? other.nextElementSibling : other.previousElementSibling) next = control(other);
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
    if (next instanceof HTMLInputElement) next.select();
  };
  const editingId = editing?.id;
  useEffect(() => {
    if (editingId === undefined) return;
    // Start typing in the first cell that can be edited.
    const first = instance.getVisibleLeafColumns().map((leaf) => editViewByColumn.get(leaf.id)).find((view) => view && !editing?.locked.has(view.name));
    if (first) document.getElementById(`${editPrefix}-${first.name}`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);
  useEffect(() => {
    // The row left the list (another page, a search): there is nothing left to edit.
    if (editingId !== undefined && !ids.includes(editingId)) setEditing(null);
  }, [editingId, ids]);
  useEffect(() => {
    // The question about a conflict belongs to the row it was asked for.
    if (editingId === undefined) setConflict(false);
  }, [editingId]);

  // ---- paging
  // A grouped table shows every group at once.
  const grouped = Boolean(loaded.groups);
  const onePage = grouped || (inBrowser && !virtual && !pagesInBrowser);
  const pages = onePage ? 1 : total === undefined ? undefined : Math.max(1, Math.ceil(total / state.size));
  const hasNext = infinite ? Boolean(many.hasNextPage) : onePage ? false : pages === undefined ? loaded.pageRows >= state.size : state.page < pages;
  useEffect(() => {
    // The last row of the last page was deleted, or a filter shortened the list.
    if (!virtual && pages !== undefined && state.page > pages && !stale) setState({ page: pages });
  }, [virtual, pages, state.page, stale, setState]);

  // ---- groups, parents and details: what is open
  // Only what the user changed is remembered; everything else follows the table's own default.
  // It lives in the view state (the URL), so a link or the back button brings the same groups, parents and details open.
  const opened = useMemo(() => parseOpen(state.open), [state.open]);
  const detailKeys = () => [...opened.keys].filter((key) => key.startsWith("d:"));
  const groupName = groupNames;
  const groupedBy = useRef(groupName);
  useEffect(() => {
    if (groupedBy.current === groupName) return;
    groupedBy.current = groupName;
    // Other groups: which of the old ones were open means nothing now. Details of rows stay.
    setState({ open: formatOpen("", detailKeys()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupName]);
  const expandDepth = treeOptions.expand === true ? Infinity : treeOptions.expand === false ? 0 : typeof treeOptions.expand === "number" ? treeOptions.expand : 1;
  // The table can say how groups start. When it does not, a long list starts closed: the headings
  // with their counts and totals are the overview, and thousands of open rows would bury them.
  const groupsOption = optionsOf("grouping").collapsed;
  const groupsStartClosed = typeof groupsOption === "boolean" ? groupsOption : loaded.matching.length > LONG_LIST;
  // While searching, parents open so that what was found can be seen.
  const searching = inBrowser && (state.search.trim() !== "" || Object.values(state.columns).some((text) => text.trim() !== ""));
  const startsOpen = (key: string, depth: number) => (key.startsWith("g:") ? !groupsStartClosed : searching || depth < expandDepth);
  const isOpen = (key: string, depth: number) => {
    const listed = opened.keys.has(key);
    // After "Expand all" or "Collapse all" the list holds the exceptions; otherwise what differs from the table's default.
    return opened.mode === "a" ? !listed : opened.mode === "n" ? listed : startsOpen(key, depth) !== listed;
  };
  const toggle = (key: string) => {
    const next = new Set(opened.keys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setState({ open: formatOpen(opened.mode, next) });
  };
  const detailOpen = (id: string) => opened.keys.has(`d:${id}`);

  // ---- rows under a parent that are loaded when it is opened
  /** Whether a row without rows under it may still have some to load. */
  const canLoad = (row: Row): boolean => {
    if (!treeLoad || Array.isArray(fetched[String(row[query.rowId])])) return false;
    if (!treeHas) return true;
    const sign = treeHas.split(".").reduce<unknown>((node, part) => (node !== null && typeof node === "object" ? (node as Row)[part] : undefined), row);
    return sign === true || (typeof sign === "number" && sign > 0);
  };
  const loadChildren = async (row: Row, depth: number) => {
    const id = String(row[query.rowId]);
    if (!treeLoad || fetched[id]) return;
    setFetched((current) => ({ ...current, [id]: "loading" }));
    try {
      const data = await fetchPath(rowPath(treeLoad, row, query.rowId, params));
      // A bare list, the list's own envelope, or any object with one list in it.
      let children = Array.isArray(data) ? (data as Row[]) : readRows(query, data).rows;
      if (children.length === 0 && data !== null && typeof data === "object" && !Array.isArray(data)) children = (Object.values(data as Row).find((value) => Array.isArray(value)) as Row[] | undefined) ?? [];
      setFetched((current) => ({ ...current, [id]: children }));
      // The parent was opened to see them.
      if (!isOpen(`r:${id}`, depth)) toggle(`r:${id}`);
    } catch {
      setFetched((current) => {
        const { [id]: _failed, ...rest } = current;
        return rest;
      });
      setNotice(t("ftg.table.childrenFailed"));
    }
  };
  const display = useMemo(
    () => buildDisplay({ count: rows.length, ids, groups: loaded.groups, nodes: loaded.nodes, isOpen, hasDetail: expandable ? detailOpen : undefined }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, ids, loaded, state.open, expandable, expandDepth, groupsStartClosed, searching],
  );
  /** Everything that can be opened: every group, or every row with rows under it. */
  const openable = useMemo(() => {
    if (loaded.groups) return loaded.groups.map((group) => ({ key: `g:${group.key}`, depth: group.depth ?? 0 }));
    if (loaded.nodes) return loaded.nodes.flatMap((node, index) => (node.size > 0 ? [{ key: `r:${ids[index]}`, depth: node.depth }] : []));
    return [];
  }, [loaded, ids]);
  const openCount = openable.reduce((count, entry) => count + (isOpen(entry.key, entry.depth) ? 1 : 0), 0);
  const openState = openable.length === 0 ? undefined : openCount === openable.length ? "all" : openCount === 0 ? "none" : "some";
  const setAllOpen = (open: boolean) => setState({ open: formatOpen(open ? "a" : "n", detailKeys()) });
  const setSelected = (indices: number[], value: boolean) =>
    setSelection((current) => {
      const next = { ...current };
      for (const index of indices) {
        const id = ids[index] as string;
        if (value) next[id] = true;
        else delete next[id];
      }
      return next;
    });

  // ---- drawing only the lines in view, with spacers standing in for the rest
  // The `virtual-scroll` feature asks for it. A table also does it by itself as soon as it has many
  // lines to draw (an open group of thousands, a whole tree opened, a long list without pages), so
  // opening a group never puts thousands of rows on the page.
  const windowed = virtual || display.length > WINDOW_AT;
  const compact = layout.density === "compact";
  const rowHeight = compact ? ROW_HEIGHT.compact : ROW_HEIGHT.comfortable;
  // A details panel has one height while scrolling virtually, so every line's position is known.
  const detailHeight = Number(expandOptions.height) || 160;
  const viewportHeight = Number(table.features.find((feature) => feature.name === "virtual-scroll")?.options?.height) || 560;
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const tops = useMemo(() => (windowed ? measure(display, rowHeight, detailHeight) : [0]), [windowed, display, rowHeight, detailHeight]);
  const windowStart = windowed ? Math.max(0, entryAt(tops, scrollTop) - OVERSCAN) : 0;
  const windowEnd = windowed ? Math.min(display.length, entryAt(tops, scrollTop + viewportHeight) + 1 + OVERSCAN) : display.length;
  useEffect(() => {
    // A new sort, search or filter is a new list: start from its top.
    if (windowed && scroller.current) scroller.current.scrollTop = 0;
    setScrollTop(0);
  }, [windowed, firstPagePath, state.sort, groupName]);
  const fetchingMore = infinite && many.isFetchingNextPage;
  useEffect(() => {
    if (infinite && many.hasNextPage && !many.isFetchingNextPage && windowEnd >= display.length - OVERSCAN) void many.fetchNextPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [infinite, many.hasNextPage, many.isFetchingNextPage, windowEnd, display.length]);

  const sorted = sortParts(state.sort);
  const visibleData = instance.getVisibleLeafColumns().filter((column) => columnByName.has(column.id));
  const visibleColumns = visibleData.map((column) => columnByName.get(column.id) as ColumnView);
  const cellPadding = compact ? "py-1 text-sm" : "";
  const rowActions = table.rowActions.filter((action) => action.kind !== "delete" || query.remove);

  const runtime: TableRuntime = {
    table,
    query,
    ui,
    t,
    locale,
    direction,
    inBrowser,
    has,
    state,
    setState,
    layout,
    setLayout: (update) => setLayout(update),
    resetLayout: () => setLayout(defaultPreferences(table)),
    layoutIsDefault: isDefault(table, layout),
    rows,
    matchingRows: loaded.matching,
    // In the browser everything is loaded; a paged API is complete only once every row has arrived.
    complete: inBrowser || (total !== undefined && loaded.pageRows >= total),
    total,
    pageRows: loaded.pageRows,
    groupBy: groupColumn?.name ?? "",
    groupBys: groupColumns.map((column) => column.name),
    groupableColumns,
    groups: loaded.groups?.length,
    tree: Boolean(loaded.nodes),
    setAllOpen,
    openState,
    pages,
    hasNext,
    loading,
    fetching,
    failed,
    refetch,
    columns: visibleColumns,
    allColumns: table.columns,
    selectedRows,
    clearSelection: () => setSelection({}),
    runAction,
    open: (to, row) => navigate(rowPath(to, row ?? {}, query.rowId, params)),
    canSeeCell: (row, column) => cellAllowed(access, fieldOf(column), row),
    pivot: pivotFeature
      ? {
          on: Boolean(pivotChoice),
          rows: pivotChoice?.rows.map((column) => column.name).join(",") ?? "",
          columns: pivotChoice?.columns.map((column) => column.name).join(",") ?? "",
          value: pivotChoice ? (pivotChoice.measure?.name ?? COUNT) : "",
          dimensions: pivotDimensions,
          measures: pivotMeasures,
          defaults: pivotDimensions.length >= 2 ? defaultPivot(table) : undefined,
          set: (next) => setState({ pivot: next ? formatPivot(next) : "" }),
        }
      : undefined,
    batch:
      batchFeature && edit
        ? {
            on: batchOn,
            changed: Object.keys(drafts).length,
            saving: batchSaving,
            start: () => {
              setEditing(null);
              setNotice(undefined);
              setBatchOn(true);
            },
            save: reviewBatch,
            discard: () => {
              setDrafts({});
              setBatchOn(false);
              setNotice(undefined);
            },
          }
        : undefined,
  };

  /** The enabled features of one slot, in the order the table lists them. */
  const slot = (name: TableFeatureSlot, column?: ColumnView): ReactNode[] =>
    table.features
      .filter((feature) => (tableFeatureMetaByName[feature.name]?.slot ?? (feature.options?.slot as string | undefined) ?? "toolbar-end") === name)
      .map((feature) => {
        const Component = featureComponents[feature.name];
        if (!Component) {
          // A behavior has no component; anything else unknown is a missing registration.
          if (!tableFeatureMetaByName[feature.name]) {
            console.error(`ftg: unknown table feature "${feature.name}". Register it in <FtgProvider tableFeatures> or upgrade ftg.`);
          }
          return null;
        }
        return <Component key={feature.name} runtime={runtime} options={feature.options ?? {}} column={column} />;
      });

  type Pinnable = { getIsPinned: () => false | "start" | "end"; getStart: (position?: "start" | "end") => number; getAfter: (position?: "start" | "end") => number };
  const pinStyle = (column: Pinnable): CSSProperties | undefined => {
    const pin = column.getIsPinned();
    if (!pin) return undefined;
    return pin === "start" ? { position: "sticky", insetInlineStart: column.getStart("start"), zIndex: 1 } : { position: "sticky", insetInlineEnd: column.getAfter("end"), zIndex: 1 };
  };
  /** Header cells stay in view while the rows scroll under them. */
  const headStyle = (column: Pinnable, top: number): CSSProperties => {
    const pinned = pinStyle(column);
    return windowed ? { ...pinned, position: "sticky", top, zIndex: pinned ? 3 : 2 } : (pinned ?? {});
  };

  const move = (name: string, step: -1 | 1) =>
    setLayout((current) => {
      const order = [...current.order];
      const index = order.indexOf(name);
      // Step over hidden columns, so one move always changes what is on screen.
      let target = index + step;
      while (order[target] !== undefined && current.hidden.includes(order[target] as string)) target += step;
      if (index < 0 || order[target] === undefined) return current;
      [order[index], order[target]] = [order[target] as string, order[index] as string];
      return { ...current, order };
    });

  const headerMenu = (column: ColumnView, label: string): ReactNode => {
    const sortable = canSort(query, column.name);
    const isSorted = sorted?.field === column.name;
    const pinned = layout.pinned.includes(column.name);
    const position = visibleData.findIndex((entry) => entry.id === column.name);
    const sorting: ReactNode[] = [];
    if (sortable.asc) sorting.push(<ui.DropdownMenuItem key="asc" onSelect={() => setState({ sort: column.name })}>{t("ftg.table.sortAsc")}</ui.DropdownMenuItem>);
    if (sortable.desc) sorting.push(<ui.DropdownMenuItem key="desc" onSelect={() => setState({ sort: `-${column.name}` })}>{t("ftg.table.sortDesc")}</ui.DropdownMenuItem>);
    if (isSorted) sorting.push(<ui.DropdownMenuItem key="clear" onSelect={() => setState({ sort: "" })}>{t("ftg.table.clearSort")}</ui.DropdownMenuItem>);
    const arrange: ReactNode[] = [];
    if (groupableColumns.some((entry) => entry.name === column.name)) {
      const names = groupColumns.map((entry) => entry.name);
      const active = names.includes(column.name);
      arrange.push(
        <ui.DropdownMenuItem key="group" onSelect={() => setState({ group: active ? names.filter((name) => name !== column.name).join(",") : column.name })}>
          {t(active ? "ftg.table.ungroup" : "ftg.table.groupByColumn")}
        </ui.DropdownMenuItem>,
      );
      // Already grouped by something else: this column can split each of those groups again.
      if (!active && names.length > 0) {
        arrange.push(
          <ui.DropdownMenuItem key="then-group" onSelect={() => setState({ group: [...names, column.name].join(",") })}>
            {t("ftg.table.thenGroupByColumn")}
          </ui.DropdownMenuItem>,
        );
      }
    }
    if (has("column-reorder")) {
      arrange.push(<ui.DropdownMenuItem key="start" disabled={position <= 0} onSelect={() => move(column.name, -1)}>{t("ftg.table.moveStart")}</ui.DropdownMenuItem>);
      arrange.push(<ui.DropdownMenuItem key="end" disabled={position < 0 || position >= visibleData.length - 1} onSelect={() => move(column.name, 1)}>{t("ftg.table.moveEnd")}</ui.DropdownMenuItem>);
    }
    if (has("column-pin")) {
      arrange.push(
        <ui.DropdownMenuItem key="pin" onSelect={() => setLayout((current) => ({ ...current, pinned: pinned ? current.pinned.filter((name) => name !== column.name) : [...current.pinned, column.name] }))}>
          {t(pinned ? "ftg.table.unpin" : "ftg.table.pin")}
        </ui.DropdownMenuItem>,
      );
    }
    // Hiding is offered only where the View menu can bring the column back.
    if (canHide) {
      arrange.push(
        <ui.DropdownMenuItem key="hide" disabled={visibleData.length <= 1} onSelect={() => setLayout((current) => ({ ...current, hidden: [...current.hidden, column.name] }))}>
          {t("ftg.table.hide")}
        </ui.DropdownMenuItem>,
      );
    }
    if (sorting.length === 0 && arrange.length === 0) return null;
    return (
      <ui.DropdownMenu>
        <ui.DropdownMenuTrigger asChild>
          <ui.Button type="button" variant="ghost" size="icon" className="size-6 shrink-0" aria-label={t("ftg.table.columnOptions", { column: label })}>
            <span aria-hidden="true">⋮</span>
          </ui.Button>
        </ui.DropdownMenuTrigger>
        <ui.DropdownMenuContent align="end">
          {sorting}
          {sorting.length > 0 && arrange.length > 0 ? <ui.DropdownMenuSeparator /> : null}
          {arrange}
        </ui.DropdownMenuContent>
      </ui.DropdownMenu>
    );
  };

  const colSpan = Math.max(1, instance.getVisibleLeafColumns().length);
  const toolbarStart = slot("toolbar-start");
  const toolbarEnd = slot("toolbar-end");
  const footer = slot("footer");
  const hasHeaderRow = table.features.some((feature) => tableFeatureMetaByName[feature.name]?.slot === "header-row" || feature.options?.slot === "header-row");
  const headerHeight = 41;
  const drawn = windowed ? display.slice(windowStart, windowEnd) : display;
  const tableRows = instance.getRowModel().rows;
  const leaves = instance.getVisibleLeafColumns();
  const format = (value: number) => new Intl.NumberFormat(locale).format(value);
  const closedArrow = direction === "rtl" ? "◂" : "▸";
  const toggleClass = "inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground";

  /** One value as its column shows it. A value the row keeps to itself is a dash and never reaches a renderer. */
  const cellContent = (original: Row, column: ColumnView, value: unknown): ReactNode => {
    if (!cellAllowed(access, fieldOf(column), original)) return "—";
    let Cell = cells[column.cell];
    if (!Cell) {
      console.error(`ftg: unknown cell "${column.cell}" (column "${column.name}"). Falling back to "text". Register it in <FtgProvider cells> or upgrade ftg.`);
      Cell = cells.text;
    }
    return Cell ? <Cell value={value} row={original} column={column} field={table.model.fields[column.name]} ui={ui} t={t} locale={locale} /> : null;
  };

  // ---- totals the API worked out itself, for the whole list
  const serverTotals = useMemo(() => {
    const at = query.response.totalsPath;
    if (!at) return undefined;
    const pages = many.data?.pages ?? [];
    let found: unknown = infinite ? pages[pages.length - 1] : single.data;
    for (const part of at.split(".")) found = found !== null && typeof found === "object" ? (found as Row)[part] : undefined;
    return found !== null && typeof found === "object" && !Array.isArray(found) ? (found as Row) : undefined;
  }, [query.response.totalsPath, infinite, many.data, single.data]);

  // ---- totals of a set of rows: the totals row, and the heading of each group
  const summaries = useMemo(() => new WeakMap<Row[], Map<string, Summary | undefined>>(), [table, access]);
  const summaryOf = (subset: Row[], column: ColumnView): Summary | undefined => {
    let cached = summaries.get(subset);
    if (!cached) {
      cached = new Map();
      summaries.set(subset, cached);
    }
    // The API's own totals cover every row, also those on other pages: they win over adding up what is loaded.
    if (subset === totalRows && serverTotals) {
      const value = serverTotals[column.path ?? column.name] ?? serverTotals[column.name];
      if (typeof value === "number" || typeof value === "string") return { kind: column.aggregate ?? "sum", parts: [{ value }] };
    }
    // What a row keeps to itself is left out of the sum as well.
    if (!cached.has(column.name)) cached.set(column.name, summarize(subset, column, table.model.fields[column.name], (row) => cellAllowed(access, fieldOf(column), row)));
    return cached.get(column.name);
  };
  const showSummary = (subset: Row[], column: ColumnView): ReactNode => {
    const summary = summaryOf(subset, column);
    if (!summary) return null;
    const field = table.model.fields[column.name];
    const Cell = cells[column.cell] ?? cells.text;
    // A sum needs no name; anything else says what it is.
    const prefix = summary.kind === "sum" ? null : <span className="me-1 text-xs font-normal text-muted-foreground">{t(`ftg.table.aggregate.${summary.kind}`)}</span>;
    if (summary.kind === "count") {
      return (
        <span className="tabular-nums" data-ftg-summary={column.name}>
          {prefix}
          {format(Number(summary.parts[0]?.value ?? 0))}
        </span>
      );
    }
    if (summary.parts.length === 0) return "—";
    return (
      <span className="inline-flex flex-col" data-ftg-summary={column.name}>
        {summary.parts.map((part, index) => (
          <span key={part.currency ?? index}>
            {prefix}
            {Cell ? (
              <Cell value={part.value} row={part.currency !== undefined && field?.money?.currencyField ? { [field.money.currencyField]: part.currency } : {}} column={column} field={field} ui={ui} t={t} locale={locale} />
            ) : (
              String(part.value)
            )}
          </span>
        ))}
      </span>
    );
  };
  /** The cells of a summary line: a label over the leading columns, then each column's own total under it. */
  const summaryCells = (subset: Row[], label: ReactNode): ReactNode[] => {
    const firstData = leaves.findIndex((leaf) => columnByName.has(leaf.id));
    let span = leaves.findIndex((leaf, index) => index > firstData && Boolean(columnByName.get(leaf.id)?.aggregate));
    if (span < 0) span = leaves.length;
    const lead = firstData >= 0 ? columnByName.get((leaves[firstData] as { id: string }).id) : undefined;
    return [
      <ui.TableCell key="label" colSpan={span} className={cellPadding}>
        <div className="flex items-center gap-3">
          {label}
          {lead?.aggregate ? <span className="ms-auto">{showSummary(subset, lead)}</span> : null}
        </div>
      </ui.TableCell>,
      ...leaves.slice(span).map((leaf) => {
        const column = columnByName.get(leaf.id);
        const align = column ? (column.align ?? cellMetaByName[column.cell]?.align ?? "start") : "start";
        return (
          <ui.TableCell
            key={leaf.id}
            style={{ width: leaf.getSize(), ...pinStyle(leaf) }}
            className={`overflow-hidden whitespace-nowrap ${cellPadding} ${leaf.getIsPinned() ? "bg-muted" : ""} ${align === "end" ? "text-end" : align === "center" ? "text-center" : ""}`}
          >
            {column?.aggregate ? showSummary(subset, column) : null}
          </ui.TableCell>
        );
      }),
    ];
  };
  const totalRows = useMemo(() => {
    if (!totalsOn) return noRows;
    const nodes = loaded.matchingNodes;
    if (!nodes) return loaded.matching;
    // In a tree a parent often already holds the sum of its children, so only top-level rows are added up unless the table says otherwise.
    const of = totalsOf === "all" || totalsOf === "leaves" ? totalsOf : "roots";
    return nodes.filter((node) => (of === "all" ? true : of === "roots" ? node.depth === 0 : node.size === 0)).map((node) => node.row);
  }, [totalsOn, totalsOf, loaded]);
  const totalLabel = serverTotals || inBrowser || (total !== undefined && loaded.pageRows >= total) ? "ftg.table.total" : infinite ? "ftg.table.loadedTotal" : "ftg.table.pageTotal";

  const groupLabel = (entry: Extract<DisplayEntry, { kind: "group" }>): ReactNode => {
    const { group } = entry;
    const column = (group.column ? columnByName.get(group.column) : undefined) ?? (groupColumn as ColumnView);
    const own = group.own ?? group.key;
    const depth = group.depth ?? 0;
    const choice = column.choices?.find((option) => option.value === own);
    const name = own === "" ? t("ftg.table.emptyGroup") : choice ? t(choice.label) : String(group.value);
    const indices = group.rows.map((_row, offset) => entry.start + offset);
    const chosen = selectable ? indices.filter((index) => selection[ids[index] as string]).length : 0;
    return (
      <div className="sticky start-2 flex w-fit items-center gap-2" style={depth > 0 ? { paddingInlineStart: depth * 20 } : undefined} data-ftg-group={group.key} data-ftg-group-depth={depth}>
        {selectable ? (
          <ui.Checkbox
            aria-label={t("ftg.table.selectGroup", { group: name })}
            checked={chosen === 0 ? false : chosen === indices.length ? true : "indeterminate"}
            onCheckedChange={(checked) => setSelected(indices, checked === true)}
          />
        ) : null}
        <button type="button" className={toggleClass} aria-expanded={entry.open} aria-label={t(entry.open ? "ftg.table.collapse" : "ftg.table.expand", { name })} onClick={() => toggle(`g:${group.key}`)}>
          <span aria-hidden="true">{entry.open ? "▾" : closedArrow}</span>
        </button>
        <span className="text-muted-foreground">{t(column.header)}</span>
        <span className="font-medium">{own === "" ? name : cellContent(group.rows[0] as Row, column, group.value)}</span>
        <span className="tabular-nums text-muted-foreground">({format(group.rows.length)})</span>
      </div>
    );
  };

  // ---- the pivot: the same rows, summarized two ways at once
  const pivotTable =
    pivot && pivotChoice && !loading && rows.length > 0
      ? (() => {
          const { rows: down, columns: across, measure } = pivotChoice;
          // A line or a column of several values names each of them, outermost first.
          const nameOf = (_side: ColumnView[], group: Group): ReactNode =>
            (group.trail ?? []).map((level, index) => (
              <Fragment key={level.column}>
                {index > 0 ? <span className="mx-1 text-muted-foreground">/</span> : null}
                {level.key === "" ? t("ftg.table.emptyGroup") : cellContent(group.rows[0] as Row, columnByName.get(level.column) as ColumnView, level.value)}
              </Fragment>
            ));
          // A cell with no rows behind it is empty, not zero.
          const valueOf = (subset: Row[]): ReactNode =>
            subset.length === 0 ? <span className="text-muted-foreground">—</span> : measure ? showSummary(subset, measure) : <span className="tabular-nums">{format(subset.length)}</span>;
          return (
            <ui.Table style={{ minWidth: "100%" }}>
              <ui.TableHeader>
                <ui.TableRow>
                  <ui.TableHead className="bg-background">{down.map((column) => t(column.header)).join(" / ")}</ui.TableHead>
                  {pivot.columns.map((group) => (
                    <ui.TableHead key={group.key} className="bg-background text-end">
                      {nameOf(across, group)}
                    </ui.TableHead>
                  ))}
                  <ui.TableHead className="bg-background text-end">{t("ftg.table.total")}</ui.TableHead>
                </ui.TableRow>
              </ui.TableHeader>
              <ui.TableBody>
                {pivot.rows.map((entry) => (
                  <ui.TableRow key={entry.group.key} data-state="pivot">
                    <ui.TableCell className="font-medium">{nameOf(down, entry.group)}</ui.TableCell>
                    {entry.cells.map((subset, index) => (
                      <ui.TableCell key={(pivot.columns[index] as Group).key} className="text-end">
                        {valueOf(subset)}
                      </ui.TableCell>
                    ))}
                    <ui.TableCell className="text-end font-medium">{valueOf(entry.group.rows)}</ui.TableCell>
                  </ui.TableRow>
                ))}
              </ui.TableBody>
              <tfoot className="border-t bg-muted/50 font-medium" data-ftg-pivot-totals>
                <ui.TableRow data-state="totals">
                  <ui.TableCell>{t("ftg.table.total")}</ui.TableCell>
                  {pivot.columns.map((group) => (
                    <ui.TableCell key={group.key} className="text-end">
                      {valueOf(group.rows)}
                    </ui.TableCell>
                  ))}
                  <ui.TableCell className="text-end">{valueOf(loaded.matching)}</ui.TableCell>
                </ui.TableRow>
              </tfoot>
            </ui.Table>
          );
        })()
      : null;

  // ---- row details
  const DetailSlot = typeof expandOptions.slot === "string" ? rowDetails[expandOptions.slot] : undefined;
  if (expandable && typeof expandOptions.slot === "string" && !DetailSlot) {
    console.error(`ftg: no row details component named "${expandOptions.slot}". Pass <FtgProvider rowDetails={{ "${expandOptions.slot}": Component }}>.`);
  }
  const detailColumns = ((): ColumnView[] => {
    const known = (names: unknown[]) => names.map((name) => columnByName.get(String(name))).filter((column): column is ColumnView => Boolean(column));
    if (Array.isArray(expandOptions.columns)) return known(expandOptions.columns);
    if (DetailSlot) return [];
    // By default: what is not on screen. With every column on screen, all of them, in full.
    const hidden = known(layout.order.filter((name) => layout.hidden.includes(name)));
    return hidden.length > 0 ? hidden : table.columns;
  })();
  const detailRow = (id: string, original: Row): ReactNode => (
    <ui.TableRow key={`d:${id}`} data-state="detail" style={windowed ? { height: detailHeight } : undefined}>
      <ui.TableCell colSpan={colSpan} className="bg-muted/30" style={{ padding: 0 }}>
        <div className="sticky start-0 w-fit max-w-[min(100%,calc(100vw-3rem))] px-4 py-3 text-sm" style={windowed ? { height: detailHeight, overflow: "auto" } : undefined} data-ftg-detail={id}>
          {DetailSlot ? <DetailSlot row={original} table={table} ui={ui} t={t} locale={locale} /> : null}
          {detailColumns.length > 0 ? (
            <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1.5 [&_.truncate]:whitespace-normal">
              {detailColumns.map((column) => (
                <Fragment key={column.name}>
                  <dt className="text-muted-foreground">{t(column.header)}</dt>
                  <dd>{cellContent(original, column, getPath(original, column.path ?? column.name))}</dd>
                </Fragment>
              ))}
            </dl>
          ) : null}
        </div>
      </ui.TableCell>
    </ui.TableRow>
  );
  // The column that carries the indent and the arrows of a tree: the first one on screen, unless the table names one.
  const treeColumn = loaded.nodes ? (typeof treeOptions.column === "string" && visibleColumns.some((column) => column.name === treeOptions.column) ? treeOptions.column : visibleColumns[0]?.name) : undefined;

  return (
    <div className={`flex flex-col gap-3 ${className ?? ""}`} data-ftg-table={table.id} ref={container}>
      {toolbarStart.length > 0 || toolbarEnd.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" data-ftg-toolbar>
          {toolbarStart}
          <div className="flex-1" />
          {toolbarEnd}
        </div>
      ) : null}

      {slot("above")}

      {notice ? (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      ) : null}
      {conflict && editing ? (
        <div className="flex flex-wrap items-center gap-2" data-ftg-conflict>
          <ui.Button type="button" variant="outline" size="sm" disabled={editing.saving} onClick={() => void reloadConflict()}>
            {t("ftg.table.conflictReload")}
          </ui.Button>
          {edit?.operation.readOperation ? (
            <ui.Button type="button" variant="outline" size="sm" disabled={editing.saving} onClick={() => void overwriteConflict()}>
              {t("ftg.table.conflictOverwrite")}
            </ui.Button>
          ) : null}
        </div>
      ) : null}

      <div
        ref={scroller}
        className={`overflow-auto rounded-md border ${stale ? "opacity-60" : ""}`}
        style={windowed ? { maxHeight: viewportHeight } : undefined}
        aria-busy={fetching}
        data-ftg-scroller
        data-ftg-pivot={pivotTable ? "" : undefined}
        onKeyDown={editing || batchOn ? moveBetweenCells : undefined}
        onScroll={windowed ? (event) => setScrollTop(event.currentTarget.scrollTop) : undefined}
      >
        {pivotTable ?? (
        <ui.Table style={{ width: instance.getTotalSize(), minWidth: "100%", tableLayout: "fixed" }}>
          <ui.TableHeader>
            {instance.getHeaderGroups().map((group) => (
              <ui.TableRow key={group.id}>
                {group.headers.map((header) => {
                  const style = { width: header.getSize(), ...headStyle(header.column, 0) };
                  const solid = header.column.getIsPinned() || windowed ? "bg-background" : "";
                  if (header.column.id === SELECT) {
                    return (
                      <ui.TableHead key={header.id} style={style} className={solid}>
                        <ui.Checkbox
                          aria-label={t("ftg.table.selectAll")}
                          checked={instance.getIsAllPageRowsSelected() ? true : instance.getIsSomePageRowsSelected() ? "indeterminate" : false}
                          onCheckedChange={(checked) => instance.toggleAllPageRowsSelected(checked === true)}
                        />
                      </ui.TableHead>
                    );
                  }
                  if (header.column.id === ACTIONS || header.column.id === EXPAND) {
                    return (
                      <ui.TableHead key={header.id} style={style} className={solid}>
                        <span className="sr-only">{t(header.column.id === EXPAND ? "ftg.table.details" : "ftg.table.rowActions")}</span>
                      </ui.TableHead>
                    );
                  }
                  const column = columnByName.get(header.column.id);
                  if (!column) return null;
                  const label = t(column.header);
                  const sortable = canSort(query, column.name);
                  const sortedAs = sorted?.field === column.name ? sorted.direction : undefined;
                  const cycle = () => {
                    // none → ascending → descending → none, skipping what the API cannot do.
                    if (!sortedAs) setState({ sort: sortable.asc ? column.name : `-${column.name}` });
                    else if (sortedAs === "asc" && sortable.desc) setState({ sort: `-${column.name}` });
                    else setState({ sort: "" });
                  };
                  const alignEnd = (column.align ?? cellMetaByName[column.cell]?.align) === "end";
                  return (
                    <ui.TableHead
                      key={header.id}
                      style={style}
                      className={`relative ${solid}`}
                      aria-sort={sortedAs === "asc" ? "ascending" : sortedAs === "desc" ? "descending" : sortable.asc || sortable.desc ? "none" : undefined}
                    >
                      {/* The options button always sits at the trailing edge, next to the column's own border.
                          A number column moves only its label to that side, so a button never lands beside the previous column's. */}
                      <div className="flex items-center gap-1" data-ftg-column={column.name}>
                        {sortable.asc || sortable.desc ? (
                          <button type="button" onClick={cycle} className={`flex min-w-0 flex-1 items-center gap-1 font-medium ${alignEnd ? "flex-row-reverse text-end" : "text-start"}`}>
                            <span className="truncate">{label}</span>
                            <span aria-hidden="true" className="text-muted-foreground">
                              {sortedAs === "asc" ? "↑" : sortedAs === "desc" ? "↓" : ""}
                            </span>
                          </button>
                        ) : (
                          <span className={`min-w-0 flex-1 truncate ${alignEnd ? "text-end" : ""}`}>{label}</span>
                        )}
                        {headerMenu(column, label)}
                      </div>
                      {header.column.getCanResize() ? (
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={t("ftg.table.resize", { column: label })}
                          data-resizing={header.column.getIsResizing() || undefined}
                          onMouseDown={header.getResizeHandler()}
                          onTouchStart={header.getResizeHandler()}
                          onDoubleClick={() => header.column.resetSize()}
                          className="group/resize absolute inset-y-0 end-0 z-10 flex w-2 cursor-col-resize touch-none select-none justify-end"
                        >
                          {/* The line is always drawn, so the column's edge can be seen and found; it thickens when it can be dragged. */}
                          <span
                            aria-hidden="true"
                            data-ftg-column-edge
                            className="my-2 w-px bg-border group-hover/resize:my-0 group-hover/resize:w-0.5 group-hover/resize:bg-ring group-data-[resizing]/resize:my-0 group-data-[resizing]/resize:w-0.5 group-data-[resizing]/resize:bg-ring"
                          />
                        </div>
                      ) : null}
                    </ui.TableHead>
                  );
                })}
              </ui.TableRow>
            ))}
            {hasHeaderRow ? (
              <ui.TableRow data-state="filters">
                {instance.getVisibleLeafColumns().map((leaf) => {
                  const column = columnByName.get(leaf.id);
                  const solid = leaf.getIsPinned() || windowed ? "bg-background" : "";
                  return (
                    <ui.TableHead key={leaf.id} style={{ width: leaf.getSize(), ...headStyle(leaf, headerHeight) }} className={`py-1 ${solid}`}>
                      {column ? slot("header-row", column) : null}
                    </ui.TableHead>
                  );
                })}
              </ui.TableRow>
            ) : null}
          </ui.TableHeader>
          <ui.TableBody>
            {loading ? (
              Array.from({ length: Math.min(state.size, 8) }, (_, index) => (
                <ui.TableRow key={`skeleton-${index}`}>
                  <ui.TableCell colSpan={colSpan} className={cellPadding}>
                    <ui.Skeleton className="h-5 w-full" />
                    {index === 0 ? <span className="sr-only">{t("ftg.table.loading")}</span> : null}
                  </ui.TableCell>
                </ui.TableRow>
              ))
            ) : failed && rows.length === 0 ? (
              <ui.TableRow>
                <ui.TableCell colSpan={colSpan} className="py-8 text-center">
                  <div role="alert" className="flex flex-col items-center gap-2">
                    <span className="text-sm text-destructive">{t("ftg.table.error")}</span>
                    <ui.Button type="button" variant="outline" size="sm" onClick={refetch}>
                      {t("ftg.table.retry")}
                    </ui.Button>
                  </div>
                </ui.TableCell>
              </ui.TableRow>
            ) : rows.length === 0 ? (
              <ui.TableRow>
                <ui.TableCell colSpan={colSpan} className="py-8 text-center">
                  <div className="flex flex-col items-center gap-1">
                    <span className="font-medium">{t(table.empty.title)}</span>
                    {table.empty.description ? <span className="text-sm text-muted-foreground">{t(table.empty.description)}</span> : null}
                  </div>
                </ui.TableCell>
              </ui.TableRow>
            ) : (
              <>
                {windowed && windowStart > 0 ? (
                  <ui.TableRow style={{ height: tops[windowStart] }}>
                    <ui.TableCell colSpan={colSpan} style={{ padding: 0 }} />
                  </ui.TableRow>
                ) : null}
                {drawn.map((entry) => {
                  if (entry.kind === "group") {
                    return (
                      <ui.TableRow key={`g:${entry.key}`} data-state="group" className="bg-muted/40" style={windowed ? { height: rowHeight } : undefined}>
                        {summaryCells(entry.group.rows, groupLabel(entry))}
                      </ui.TableRow>
                    );
                  }
                  const row = tableRows[entry.index];
                  if (!row) return null;
                  if (entry.kind === "detail") return detailRow(row.id, row.original);
                  return (
                    <ui.TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined} style={windowed ? { height: rowHeight } : undefined}>
                      {row.getVisibleCells().map((cell) => {
                        const style = { width: cell.column.getSize(), ...pinStyle(cell.column) };
                        const solid = cell.column.getIsPinned() ? "bg-background" : "";
                        if (cell.column.id === SELECT) {
                          return (
                            <ui.TableCell key={cell.id} style={style} className={`${cellPadding} ${solid}`}>
                              <ui.Checkbox
                                aria-label={t("ftg.table.selectRow")}
                                checked={row.getIsSelected()}
                                // Selecting a parent selects everything under it.
                                onCheckedChange={(checked) =>
                                  entry.size > 0 ? setSelected(Array.from({ length: entry.size + 1 }, (_value, offset) => entry.index + offset), checked === true) : row.toggleSelected(checked === true)
                                }
                              />
                            </ui.TableCell>
                          );
                        }
                        if (cell.column.id === EXPAND) {
                          const open = detailOpen(row.id);
                          return (
                            <ui.TableCell key={cell.id} style={style} className={`${cellPadding} ${solid}`}>
                              <button
                                type="button"
                                className={toggleClass}
                                aria-expanded={open}
                                aria-label={t(open ? "ftg.table.hideDetails" : "ftg.table.showDetails")}
                                onClick={() => toggle(`d:${row.id}`)}
                              >
                                <span aria-hidden="true">{open ? "−" : "+"}</span>
                              </button>
                            </ui.TableCell>
                          );
                        }
                        if (cell.column.id === ACTIONS) {
                          if (editing?.id === row.id) {
                            return (
                              <ui.TableCell key={cell.id} style={style} className={`${cellPadding} ${solid}`}>
                                <div className="flex items-center gap-1">
                                  <ui.Button type="button" variant="ghost" size="icon" className="size-7" disabled={editing.saving} aria-label={t("ftg.table.saveRow")} onClick={() => void saveEdit()}>
                                    <span aria-hidden="true">✓</span>
                                  </ui.Button>
                                  <ui.Button type="button" variant="ghost" size="icon" className="size-7" disabled={editing.saving} aria-label={t("ftg.table.cancelEdit")} onClick={() => setEditing(null)}>
                                    <span aria-hidden="true">✕</span>
                                  </ui.Button>
                                </div>
                              </ui.TableCell>
                            );
                          }
                          const offered = rowActions.filter((action) => rowActionAllowed(access, action.id, row.original));
                          // A row can refuse to be changed (an approved invoice, say).
                          const canEdit = rowEdit && recordCapabilities(access, row.original)?.update !== false;
                          const changedRow = batchOn ? drafts[row.id] : undefined;
                          if (offered.length === 0 && !canEdit && !changedRow) return <ui.TableCell key={cell.id} style={style} className={`${cellPadding} ${solid}`} />;
                          return (
                            <ui.TableCell key={cell.id} style={style} className={`${cellPadding} ${solid}`}>
                              <div className="flex items-center gap-1">
                                {changedRow ? (
                                  <>
                                    <ui.Button type="button" variant="ghost" size="icon" className="size-7" disabled={batchSaving} aria-label={t("ftg.table.batchUndoRow")} onClick={() => setDrafts(({ [row.id]: _undone, ...others }) => others)}>
                                      <span aria-hidden="true">↺</span>
                                    </ui.Button>
                                    {changedRow.rowError ? (
                                      <span role="img" className="text-destructive" title={changedRow.rowError} aria-label={changedRow.rowError} data-ftg-row-error>
                                        ⚠
                                      </span>
                                    ) : null}
                                  </>
                                ) : null}
                                {canEdit ? (
                                  // One row at a time: what is being typed in another row is not thrown away by a stray click.
                                  <ui.Button type="button" variant="ghost" size="icon" className="size-7" disabled={editing !== null || batchOn} aria-label={t("ftg.table.editRow")} onClick={() => startEdit(row.original, row.id)}>
                                    <span aria-hidden="true">✎</span>
                                  </ui.Button>
                                ) : null}
                                {offered.length > 0 ? (
                                  <ui.DropdownMenu>
                                    <ui.DropdownMenuTrigger asChild>
                                      <ui.Button type="button" variant="ghost" size="icon" className="size-7" aria-label={t("ftg.table.rowActions")}>
                                        <span aria-hidden="true">⋯</span>
                                      </ui.Button>
                                    </ui.DropdownMenuTrigger>
                                    <ui.DropdownMenuContent align="end">
                                      {offered.map((action) => (
                                        <ui.DropdownMenuItem key={action.id} variant={action.destructive ? "destructive" : "default"} onSelect={() => runAction(action, [row.original])}>
                                          {t(action.label)}
                                        </ui.DropdownMenuItem>
                                      ))}
                                    </ui.DropdownMenuContent>
                                  </ui.DropdownMenu>
                                ) : null}
                              </div>
                            </ui.TableCell>
                          );
                        }
                        const column = columnByName.get(cell.column.id);
                        if (!column) return null;
                        // The row being edited with its pencil, or, while many rows are edited, every row that allows it.
                        const draft = editing?.id === row.id ? editing : batchOn ? (drafts[row.id] ?? baseDraft(row.original, row.id)) : undefined;
                        const editView = draft ? editViewByColumn.get(column.name) : undefined;
                        if (draft && editView && !draft.locked.has(editView.name) && cellAllowed(access, fieldOf(column), row.original)) {
                          const changed = batchOn && drafts[row.id] !== undefined && !same(draft.values[editView.name], baseDraft(row.original, row.id)?.values[editView.name]);
                          const Editor = widgets[editView.widget] ?? widgets.text;
                          const editId = editIdOf(row.id, editView.name);
                          const message = draft.errors[editView.name];
                          const label = t(column.header);
                          const control = Editor ? (
                            <Editor
                              id={editId}
                              name={editView.name}
                              field={editFields[editView.name] ?? { type: "string", required: false }}
                              view={editView}
                              value={draft.values[editView.name]}
                              onChange={(value) => changeCell(draft, editView.name, value)}
                              onBlur={() => undefined}
                              disabled={draft.saving || batchSaving}
                              invalid={Boolean(message)}
                              describedBy={message ? `${editId}-error` : undefined}
                              options={editOptions[editView.name]?.options ?? []}
                              optionsLoading={editOptions[editView.name]?.loading ?? false}
                              ui={ui}
                              t={t}
                              locale={locale}
                              registry={registry}
                            />
                          ) : null;
                          return (
                            <ui.TableCell key={cell.id} style={style} className={`py-1 align-top ${solid}`}>
                              <div
                                data-ftg-edit={editView.name}
                                data-ftg-changed={changed || undefined}
                                // A changed cell is marked, so what will be saved can be seen at a glance.
                                className={changed ? "rounded-sm ring-2 ring-ring ring-offset-1" : undefined}
                                onKeyDown={(event) => {
                                  // With many rows open, Enter and Escape belong to the inputs: saving is one deliberate click.
                                  if (batchOn) return;
                                  if (event.key === "Escape") setEditing(null);
                                  // Enter in a text box saves the row; in a menu or a multi-line box it keeps its own meaning.
                                  else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                                    event.preventDefault();
                                    void saveEdit();
                                  }
                                }}
                              >
                                {editView.widget === "radio" ? (
                                  <div role="group" aria-label={label}>
                                    {control}
                                  </div>
                                ) : (
                                  <label className="block">
                                    <span className="sr-only">{label}</span>
                                    {control}
                                  </label>
                                )}
                                {message ? (
                                  <p id={`${editId}-error`} role="alert" className="pt-1 text-xs whitespace-normal text-destructive">
                                    {shownError(message)}
                                  </p>
                                ) : null}
                              </div>
                            </ui.TableCell>
                          );
                        }
                        const align = column.align ?? cellMetaByName[column.cell]?.align ?? "start";
                        const content = cellContent(row.original, column, cell.getValue());
                        const name = String(cell.getValue() ?? "");
                        return (
                          <ui.TableCell
                            key={cell.id}
                            style={style}
                            className={`overflow-hidden whitespace-nowrap ${cellPadding} ${solid} ${align === "end" ? "text-end" : align === "center" ? "text-center" : ""}`}
                          >
                            {treeColumn === column.name ? (
                              // Each level sits one step further in; a row with rows under it gets the arrow.
                              <div className="flex items-center gap-1" style={{ paddingInlineStart: entry.depth * 20 }} data-ftg-depth={entry.depth}>
                                {entry.size > 0 ? (
                                  <button type="button" className={toggleClass} aria-expanded={entry.open} aria-label={t(entry.open ? "ftg.table.collapse" : "ftg.table.expand", { name })} onClick={() => toggle(`r:${row.id}`)}>
                                    <span aria-hidden="true">{entry.open ? "▾" : closedArrow}</span>
                                  </button>
                                ) : canLoad(row.original) ? (
                                  // Nothing under it yet: opening it asks the API for its rows.
                                  <button type="button" className={toggleClass} aria-expanded={false} aria-busy={fetched[row.id] === "loading" || undefined} disabled={fetched[row.id] === "loading"} aria-label={t("ftg.table.expand", { name })} onClick={() => void loadChildren(row.original, entry.depth)} data-ftg-load-children>
                                    <span aria-hidden="true">{fetched[row.id] === "loading" ? "…" : closedArrow}</span>
                                  </button>
                                ) : (
                                  <span className="inline-block size-6 shrink-0" />
                                )}
                                <div className="min-w-0 flex-1">{content}</div>
                              </div>
                            ) : (
                              content
                            )}
                          </ui.TableCell>
                        );
                      })}
                    </ui.TableRow>
                  );
                })}
                {windowed && windowEnd < display.length ? (
                  <ui.TableRow style={{ height: (tops[display.length] as number) - (tops[windowEnd] as number) }}>
                    <ui.TableCell colSpan={colSpan} style={{ padding: 0 }} />
                  </ui.TableRow>
                ) : null}
                {fetchingMore ? (
                  <ui.TableRow style={{ height: rowHeight }}>
                    <ui.TableCell colSpan={colSpan} className="text-center text-sm text-muted-foreground">
                      {t("ftg.table.loadingMore")}
                    </ui.TableCell>
                  </ui.TableRow>
                ) : null}
              </>
            )}
          </ui.TableBody>
          {totalsOn && rows.length > 0 && !loading ? (
            // Under virtual scrolling the totals stay in view at the bottom, as the header does at the top.
            <tfoot className={`border-t font-medium ${windowed ? "bg-muted" : "bg-muted/50"}`} style={windowed ? { position: "sticky", bottom: 0, zIndex: 2 } : undefined} data-ftg-totals>
              <ui.TableRow data-state="totals">{summaryCells(totalRows, <span className="sticky start-2">{t(totalLabel)}</span>)}</ui.TableRow>
            </tfoot>
          ) : null}
        </ui.Table>
        )}
      </div>

      {footer.length > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-3 text-sm" data-ftg-footer>
          {footer}
        </div>
      ) : null}

      <ui.Dialog open={reviewing} onOpenChange={(open) => (!open ? setReviewing(false) : undefined)}>
        <ui.DialogContent>
          <ui.DialogHeader>
            <ui.DialogTitle>{t("ftg.table.batchReviewTitle", { count: Object.keys(drafts).length })}</ui.DialogTitle>
            <ui.DialogDescription>{""}</ui.DialogDescription>
          </ui.DialogHeader>
          {reviewing ? (
            // What is about to be sent, row by row: the old value and the new one.
            <ul className="flex max-h-80 flex-col gap-2 overflow-auto text-sm" data-ftg-batch-review>
              {Object.values(drafts)
                .slice(0, 20)
                .map((draft) => {
                  const start = baseDraft(draft.original, draft.id);
                  const shown = (view: FieldView, value: unknown) => {
                    if (value === null || value === undefined || value === "") return "—";
                    if (typeof value === "boolean") return t(value ? "ftg.table.yes" : "ftg.table.no");
                    const option = editOptions[view.name]?.options.find((entry) => entry.value === String(value));
                    return option ? option.label : typeof value === "object" ? JSON.stringify(value) : String(value);
                  };
                  // A row is named by what the user sees first in it.
                  const lead = visibleColumns[0] ?? table.columns[0];
                  return (
                    <li key={draft.id} className="flex flex-col gap-0.5">
                      <span className="font-medium">{String(getPath(draft.original, lead?.path ?? lead?.name ?? query.rowId) ?? draft.id)}</span>
                      {editViews
                        .filter((view) => !same(draft.values[view.name], start?.values[view.name]))
                        .map((view) => (
                          <span key={view.name} className="text-muted-foreground">
                            {t(view.label)}: {shown(view, start?.values[view.name])} → <span className="text-foreground">{shown(view, draft.values[view.name])}</span>
                          </span>
                        ))}
                    </li>
                  );
                })}
              {Object.keys(drafts).length > 20 ? <li className="text-muted-foreground">{t("ftg.table.batchReviewMore", { count: Object.keys(drafts).length - 20 })}</li> : null}
            </ul>
          ) : null}
          <ui.DialogFooter>
            <ui.Button type="button" variant="outline" onClick={() => setReviewing(false)}>
              {t("ftg.table.cancel")}
            </ui.Button>
            <ui.Button type="button" onClick={() => void commitBatch()}>
              {t("ftg.table.batchSave")}
            </ui.Button>
          </ui.DialogFooter>
        </ui.DialogContent>
      </ui.Dialog>

      <ui.Dialog open={pendingAction !== null} onOpenChange={(open) => (!open ? setPendingAction(null) : undefined)}>
        <ui.DialogContent>
          <ui.DialogHeader>
            <ui.DialogTitle>{pendingAction?.action.confirm ? t(pendingAction.action.confirm.title) : ""}</ui.DialogTitle>
            <ui.DialogDescription>{pendingAction?.action.confirm?.description ? t(pendingAction.action.confirm.description) : ""}</ui.DialogDescription>
          </ui.DialogHeader>
          <ui.DialogFooter>
            <ui.Button type="button" variant="outline" onClick={() => setPendingAction(null)}>
              {t("ftg.table.cancel")}
            </ui.Button>
            <ui.Button
              type="button"
              variant={pendingAction?.action.destructive ? "destructive" : "default"}
              onClick={() => {
                const pending = pendingAction;
                setPendingAction(null);
                if (pending) perform(pending.action, pending.rows);
              }}
            >
              {pendingAction ? t(pendingAction.action.label) : ""}
            </ui.Button>
          </ui.DialogFooter>
        </ui.DialogContent>
      </ui.Dialog>

      <ui.Dialog open={pendingDelete !== null} onOpenChange={(open) => (!open && !deleting ? setPendingDelete(null) : undefined)}>
        <ui.DialogContent>
          <ui.DialogHeader>
            <ui.DialogTitle>{(pendingDelete?.length ?? 0) > 1 ? t("ftg.table.deleteManyTitle", { count: pendingDelete?.length }) : t("ftg.table.deleteTitle")}</ui.DialogTitle>
            <ui.DialogDescription>{t("ftg.table.deleteDescription")}</ui.DialogDescription>
          </ui.DialogHeader>
          <ui.DialogFooter>
            <ui.Button type="button" variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>
              {t("ftg.table.cancel")}
            </ui.Button>
            <ui.Button type="button" variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {t(deleting ? "ftg.table.deleting" : "ftg.table.deleteConfirm")}
            </ui.Button>
          </ui.DialogFooter>
        </ui.DialogContent>
      </ui.Dialog>
    </div>
  );
}
