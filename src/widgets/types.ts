import type { ComponentType } from "react";
import type { FieldDef, FieldView, Message, TransformStep } from "../core/types";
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
  empty: string | number | boolean | null | unknown[];
  /** One-line terminal sketch of the input, used by the layout previews. */
  sketch: string;
  /** Not drawn (still part of form state and the payload). */
  hidden?: boolean;
  /** Extra transform steps for a field using this widget, on top of the generator's defaults. */
  transforms?: (name: string, field: FieldDef) => { toForm?: TransformStep[]; toWrite?: TransformStep[] };
};

export type Option = { value: string; label: string };

export type Translate = (message: Message | string, params?: Record<string, unknown>) => string;

/** Loads the choices of a select-like field. The same shape as a data source of the provider. */
export type OptionLoader = (context: { field: string; values: Record<string, unknown> }) => Promise<Option[]> | Option[];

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
  registry?: { widgets: Record<string, WidgetComponent>; dataSources: Record<string, OptionLoader> };
};

export type WidgetComponent = ComponentType<WidgetProps>;
