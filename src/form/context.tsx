import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import type { AccessDef, PermissionAdapter } from "../core/access";
import { builtinTransforms, type TransformRegistry } from "../core/transforms";
import type { Conventions, Message, OptionsDef } from "../core/types";
import type { FtgUiContract } from "../core/ui-contract";
import { builtinCells, type CellComponent } from "../table/cells";
import { builtinTableFeatures } from "../table-features/components";
import type { RowDetailComponent, TableFeatureComponent } from "../table-features/types";
import { builtinWidgets } from "../widgets/components";
import { isFixedWidget, metasFor } from "../widgets/metas";
import type { Option, Translate, Uploader, WidgetComponent, WidgetMeta } from "../widgets/types";
import { engineMessages, interpolate } from "./messages";
import { optionsLoader } from "./options";

export type ApiRequest = { method: string; path: string; body?: unknown };
export type ApiResponse = { status: number; data: unknown };

/** One named backend. The project owns the HTTP call: base URL, auth and headers stay there. */
export type ApiClient = {
  request: (request: ApiRequest) => Promise<ApiResponse>;
  conventions?: Conventions;
};

/** Loads the choices of a select-like field. `values` holds the current form values. */
export type DataSource = (context: { field: string; values: Record<string, unknown>; /** What the user typed into a field that searches. */ search?: string }) => Promise<Option[]> | Option[];

/**
 * A hook returning the project's translator (next-intl, react-i18next…), or undefined to use the
 * built-in one. It returns undefined for a key it does not have, so the engine can fall back.
 */
export type UseTranslate = () => (key: string, params?: Record<string, unknown>) => string | undefined;

export type FtgProviderProps = {
  /** The injected UI kit, from `ftg.ui.ts`. */
  ui: FtgUiContract;
  locale?: string;
  /** Project catalog for the current locale (flat `key: text`). */
  messages?: Record<string, string>;
  useTranslate?: UseTranslate;
  apis?: Record<string, ApiClient>;
  /**
   * Project widgets by name. The built-ins of the first releases (text, select, date, …) cannot be
   * replaced. A built-in added later never takes over a name registered here: yours keeps drawing its fields.
   */
  widgets?: Record<string, WidgetComponent>;
  dataSources?: Record<string, DataSource>;
  /**
   * Choices ftg loads by itself, each from a list endpoint of the API: the list in the generated
   * `options.gen.ts`. Each becomes a data source under its own name, asked through `apis`. A
   * data source of the same name in `dataSources` replaces it.
   */
  options?: OptionsDef[];
  /** Functions that send a file and give back what to store, by the name a `file` or `image` field gives in `options.upload`. */
  uploaders?: Record<string, Uploader>;
  transforms?: TransformRegistry;
  /** Project cell types by name, for table columns. A project name never replaces a built-in one. */
  cells?: Record<string, CellComponent>;
  /** Project table features by name (toolbar items, footers…). A project name never replaces a built-in one. */
  tableFeatures?: Record<string, TableFeatureComponent>;
  /** Handlers for custom row actions, by action id. Receives the rows the action applies to. */
  actions?: Record<string, RowActionHandler>;
  /** Components drawn under an opened row, by the name a table's `row-expand` feature gives in `options.slot`. */
  rowDetails?: Record<string, RowDetailComponent>;
  /** Access rules per entity, from `ftg access` (the generated `access.gen.ts`). */
  access?: Record<string, AccessDef>;
  /** How to ask the project's permission system. Needed as soon as any entity has access rules. */
  permissions?: PermissionAdapter;
  /** How to go to another page (a router's push). Default: a full page navigation. */
  navigate?: (href: string) => void;
  children?: ReactNode;
};

export type RowActionHandler = (rows: Record<string, unknown>[]) => void | Promise<void>;

type FtgContextValue = {
  ui: FtgUiContract;
  locale: string;
  t: Translate;
  apis: Record<string, ApiClient>;
  widgets: Record<string, WidgetComponent>;
  /** Metadata of the built-in widgets in use: without those whose name the project draws itself. */
  widgetMeta: Record<string, WidgetMeta>;
  dataSources: Record<string, DataSource>;
  uploaders: Record<string, Uploader>;
  transforms: TransformRegistry;
  cells: Record<string, CellComponent>;
  tableFeatures: Record<string, TableFeatureComponent>;
  actions: Record<string, RowActionHandler>;
  rowDetails: Record<string, RowDetailComponent>;
  access: Record<string, AccessDef>;
  permissions?: PermissionAdapter;
  navigate: (href: string) => void;
};

const FtgContext = createContext<FtgContextValue | null>(null);

/**
 * Two sets of data sources as one: `first` is asked as it is, `second` only for a name it does
 * not have. `first` is not copied, so an object that answers names on the fly (a Proxy) keeps
 * doing so.
 */
function layered(first: Record<string, DataSource>, second: Record<string, DataSource>): Record<string, DataSource> {
  return new Proxy(first, {
    get: (target, name, receiver) => (Reflect.get(target, name, receiver) as DataSource | undefined) ?? (typeof name === "string" ? second[name] : undefined),
    has: (target, name) => Reflect.has(target, name) || (typeof name === "string" && name in second),
  });
}

const noTranslate: UseTranslate = () => () => undefined;
const noAccess: Record<string, AccessDef> = {};
const noRowDetails: Record<string, RowDetailComponent> = {};
const noUploaders: Record<string, Uploader> = {};

export function FtgProvider(props: FtgProviderProps) {
  const locale = props.locale ?? "en";
  const projectT = (props.useTranslate ?? noTranslate)();

  const t = useMemo<Translate>(() => {
    const builtin = engineMessages[locale] ?? engineMessages[locale.split("-")[0] ?? "en"] ?? engineMessages.en ?? {};
    const english = engineMessages.en ?? {};
    return (message: Message | string, params) => {
      const key = typeof message === "string" ? message : message.key;
      const fallback = typeof message === "string" ? undefined : message.default;
      // Lookup order: project translation → built-in engine text → schema default → key.
      const fromProject = projectT(key, params) ?? props.messages?.[key];
      const template = fromProject ?? builtin[key] ?? english[key] ?? fallback ?? key;
      return interpolate(template, params);
    };
  }, [locale, projectT, props.messages]);

  // Each registry keeps its identity until its own prop changes, so passing one prop inline
  // (`apis={{ core }}`) does not make everything that reads the others recompute.
  // The original built-ins cannot be replaced, so a project cannot silently change one for every screen.
  // A built-in added later stands aside for a project widget that already has its name.
  const widgets = useMemo(() => {
    const out: Record<string, WidgetComponent> = { ...builtinWidgets };
    for (const [name, widget] of Object.entries(props.widgets ?? {})) if (!isFixedWidget(name)) out[name] = widget;
    return out;
  }, [props.widgets]);
  const widgetMeta = useMemo(() => metasFor(Object.keys(props.widgets ?? {})), [props.widgets]);
  // The generated loaders ask through whatever API clients the provider has at that moment.
  const apisNow = useRef(props.apis ?? {});
  apisNow.current = props.apis ?? {};
  const dataSources = useMemo<Record<string, DataSource>>(() => {
    const own = props.dataSources ?? {};
    if (!props.options || props.options.length === 0) return own;
    return layered(own, Object.fromEntries(props.options.map((def) => [def.name, optionsLoader(def, () => apisNow.current)])));
  }, [props.options, props.dataSources]);
  const transforms = useMemo(() => ({ ...props.transforms, ...builtinTransforms }), [props.transforms]);
  const cells = useMemo(() => ({ ...props.cells, ...builtinCells }), [props.cells]);
  const tableFeatures = useMemo(() => ({ ...props.tableFeatures, ...builtinTableFeatures }), [props.tableFeatures]);
  const value = useMemo<FtgContextValue>(
    () => ({
      ui: props.ui,
      locale,
      t,
      apis: props.apis ?? {},
      widgets,
      widgetMeta,
      dataSources,
      uploaders: props.uploaders ?? noUploaders,
      transforms,
      cells,
      tableFeatures,
      actions: props.actions ?? {},
      rowDetails: props.rowDetails ?? noRowDetails,
      access: props.access ?? noAccess,
      permissions: props.permissions,
      navigate: props.navigate ?? ((href: string) => window.location.assign(href)),
    }),
    [props.ui, locale, t, props.apis, widgets, widgetMeta, dataSources, props.uploaders, transforms, cells, tableFeatures, props.actions, props.rowDetails, props.navigate, props.access, props.permissions],
  );

  return <FtgContext.Provider value={value}>{props.children}</FtgContext.Provider>;
}

export function useFtg(): FtgContextValue {
  const value = useContext(FtgContext);
  if (!value) throw new Error("ftg: <FtgForm> must be rendered inside <FtgProvider ui={ui}>.");
  return value;
}

/**
 * The same context with more data sources, for a part of the page that brings its own choices
 * (the input gallery). Not exported from the package: a project passes data sources to the provider.
 */
export function FtgDataSources(props: { dataSources: Record<string, DataSource>; uploaders?: Record<string, Uploader>; children?: ReactNode }) {
  const parent = useFtg();
  const value = useMemo<FtgContextValue>(
    () => ({ ...parent, dataSources: layered(props.dataSources, parent.dataSources), uploaders: props.uploaders ? { ...parent.uploaders, ...props.uploaders } : parent.uploaders }),
    [parent, props.dataSources, props.uploaders],
  );
  return <FtgContext.Provider value={value}>{props.children}</FtgContext.Provider>;
}
