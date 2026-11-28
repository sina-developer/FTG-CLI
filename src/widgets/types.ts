import type { ComponentType } from "react";
import type { FieldDef, FieldType, FieldView, Message, TransformStep } from "../core/types";
import type { FtgUiContract, FtgUiPrimitive } from "../core/ui-contract";

/**
 * The data half of a widget: everything the CLI needs, with no React in it.
 * Lives in `src/widgets/<name>/meta.ts`.
 *
 * Backward compatibility: once a widget is released its `name` is permanent. Schemas in
 * projects reference widgets by name, so a name is never removed, renamed or given a
 * different value type. To change behavior incompatibly, add a new widget with a new name.
 */
export type WidgetMeta = {
  name: string;
  /** Package version that introduced the widget. */
  since: string;
  description: string;
  /** UI contract primitives the component draws with. `ftg init` installs the matching kit components. */
  ui: FtgUiPrimitive[];
  /**
   * How well this widget fits a Model field when the generator picks a default: 0 = never,
   * higher wins. Built-in scores: 1 fallback, 10 by type, 20–50 by format or hint, 100 forced.
   */
  match: (field: FieldDef, name: string) => number;
  /** Value of an untouched field in form state. */
  empty: string | number | boolean | null | unknown[] | Record<string, unknown>;
  /** One-line terminal sketch of the input, used by the layout previews. */
  sketch: string;
  /** Takes the full row in a layout with more than one column (a grid of lines, a list of cards). */
  wide?: boolean;
  /**
   * The kinds of field this widget can hold. `ftg validate` reports a form that puts it on any
   * other kind (a multi-select on a text field). Leave out for a widget that takes anything.
   */
  types?: FieldType[];
  /** Keys of `options` in the view the widget cannot work without (the mask of a masked input). */
  requires?: string[];
  /** The `options` a newly generated view of this widget starts with, worked out from the field. */
  options?: (name: string, field: FieldDef) => Record<string, unknown> | undefined;
  /**
   * Other fields of the form this widget reads and writes (the end date of a range, named in the
   * view's options). The field is drawn again when one of them changes.
   */
  fields?: (view: FieldView) => string[];
  /** Not drawn (still part of form state and the payload). */
  hidden?: boolean;
  /** Extra transform steps for a field using this widget, on top of the generator's defaults. */
  transforms?: (name: string, field: FieldDef) => { toForm?: TransformStep[]; toWrite?: TransformStep[] };
};

/**
 * One choice of a select-like field. `parent` is the value of the option it sits under, for a
 * widget that shows a hierarchy (`tree-select`); other widgets ignore it.
 */
export type Option = { value: string; label: string; parent?: string; /** A second, smaller line where a widget has room for one. */ description?: string };

export type Translate = (message: Message | string, params?: Record<string, unknown>) => string;

/** Loads the choices of a select-like field. The same shape as a data source of the provider. */
export type OptionLoader = (context: { field: string; values: Record<string, unknown>; /** What the user typed into a field that searches (`lookup`, `record-picker`). */ search?: string }) => Promise<Option[]> | Option[];

/**
 * Sends one file somewhere (your storage, an upload endpoint) and gives back what the field
 * stores for it: usually a URL or an ID. Registered by name on the provider (`uploaders`).
 */
export type Uploader = (file: File, context: { field: string }) => Promise<string | { value: string; name?: string; url?: string }>;

/** What a widget that deals with more than its own field can reach of the form around it. */
export type WidgetForm = {
  /** The form's values right now. */
  values: () => Record<string, unknown>;
  /** Sets another field of the form (the end of a range of dates). */
  set: (name: string, value: unknown) => void;
  /** The error under another field, already translated; undefined when it has none. */
  error: (name: string) => string | undefined;
  /** The record being edited, as the API returned it. Undefined on a form that creates. */
  record?: Record<string, unknown>;
};

/** Props every widget component receives. New optional props may be added in minor versions. */
export type WidgetProps = {
  id: string;
  name: string;
  field: FieldDef;
  view: FieldView;
  value: unknown;
  onChange: (value: unknown) => void;
  onBlur: () => void;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  /** Resolved choices: enum values or the result of the field's data source. */
  options: Option[];
  optionsLoading: boolean;
  ui: FtgUiContract;
  t: Translate;
  locale: string;
  /**
   * Errors inside the value, for a widget that holds more than one input (a list of lines):
   * one entry per line, each with an error per field of the line.
   */
  errors?: unknown;
  /** The widgets and data sources of the provider, for a widget that draws other widgets inside itself. */
  registry?: {
    widgets: Record<string, WidgetComponent>;
    dataSources: Record<string, OptionLoader>;
    /** The built-in metas this project sees: without the ones whose name the project draws itself. */
    metas?: Record<string, WidgetMeta>;
    /** The provider's uploaders, for a widget that sends files. */
    uploaders?: Record<string, Uploader>;
  };
  /** The form around the field. Not given to a widget drawn inside another one (a cell of a grid of lines). */
  form?: WidgetForm;
};

export type WidgetComponent = ComponentType<WidgetProps>;
