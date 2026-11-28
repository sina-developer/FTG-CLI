import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Controller, useFormContext, useFormState, useWatch } from "react-hook-form";
import { freshEmpty } from "../core/form-values";
import type { FieldDef, FieldView, Rule } from "../core/types";
import { decodeMessage } from "../core/zod";
import type { Option, WidgetForm } from "../widgets/types";
import { useFtg } from "./context";
import { fieldState, ruleDependencies } from "./rules";

const spanClass: Record<number, string> = {
  1: "",
  2: "md:col-span-2",
  3: "md:col-span-3",
  4: "md:col-span-4",
};

/** The record a form is editing, as the API returned it. A widget reads from it what the form's values do not keep (the name behind an ID). */
export const FtgRecordContext = createContext<Record<string, unknown> | undefined>(undefined);

function useOptions(view: FieldView, field: FieldDef): { options: Option[]; loading: boolean } {
  const { dataSources, t, widgetMeta } = useFtg();
  const { control, getValues, setValue } = useFormContext();
  // Subscribes only to the fields this data source depends on.
  const dependencies = useWatch({ control, name: view.dependsOn ?? [] });
  const dependencyKey = JSON.stringify(dependencies);
  // Read through a ref: a provider re-rendering with a new object must not reload the options.
  const sources = useRef(dataSources);
  sources.current = dataSources;
  const [loaded, setLoaded] = useState<{ options: Option[]; loading: boolean }>({
    options: [],
    loading: Boolean(view.dataSource),
  });
  /** The first load fills the field's choices; later ones follow a change of a field it depends on. */
  const reloaded = useRef(false);

  useEffect(() => {
    if (!view.dataSource) return;
    const source = sources.current[view.dataSource];
    if (!source) {
      console.error(
        `ftg: data source "${view.dataSource}" (field "${view.name}") is not registered. Pass it to <FtgProvider dataSources={{ "${view.dataSource}": loader }}>.`,
      );
      setLoaded({ options: [], loading: false });
      return;
    }
    let cancelled = false;
    const followsChange = reloaded.current && (view.dependsOn?.length ?? 0) > 0;
    reloaded.current = true;
    setLoaded((previous) => ({ options: previous.options, loading: true }));
    Promise.resolve(source({ field: view.name, values: getValues() }))
      .then((options) => {
        if (cancelled) return;
        setLoaded({ options, loading: false });
        if (!followsChange) return;
        // The field it depends on changed (another country): a choice the new list does not offer (a city of the old one) is let go.
        const offered = new Set(options.map((option) => option.value));
        const current: unknown = getValues(view.name);
        if (Array.isArray(current)) {
          const kept = current.filter((entry) => offered.has(String(entry)));
          if (kept.length !== current.length) setValue(view.name, kept, { shouldDirty: true });
        } else if (current !== "" && current !== null && current !== undefined && !offered.has(String(current))) {
          setValue(view.name, freshEmpty(widgetMeta[view.widget]?.empty ?? ""), { shouldDirty: true });
        }
      })
      .catch(() => !cancelled && setLoaded({ options: [], loading: false }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.dataSource, dependencyKey]);

  if (view.dataSource) return loaded;
  if (view.choices) {
    return { options: view.choices.map((choice) => ({ value: choice.value, label: t(choice.label) })), loading: false };
  }
  return { options: (field.values ?? []).map((value) => ({ value, label: value })), loading: false };
}

export type FtgFieldProps = {
  view: FieldView;
  field: FieldDef;
  rules?: Rule[];
  /** Prefix that makes element IDs unique per form instance. */
  idPrefix: string;
  /** The user may see this field but not change it. */
  locked?: boolean;
};

/** One field: label, widget, help text and error, wired to form state. */
export function FtgField({ view, field, rules, idPrefix, locked }: FtgFieldProps) {
  const { ui, t, widgets, widgetMeta, dataSources, uploaders, locale } = useFtg();
  const { control, getValues, setValue } = useFormContext();
  const { options, loading } = useOptions(view, field);
  const registry = useMemo(() => ({ widgets, dataSources, metas: widgetMeta, uploaders }), [widgets, dataSources, widgetMeta, uploaders]);
  const record = useContext(FtgRecordContext);

  // A widget that covers more than its own field (a range of dates) is drawn again when the others change.
  const others = widgetMeta[view.widget]?.fields?.(view) ?? [];
  useWatch({ control, name: others });
  const { errors: otherErrors } = useFormState({ control, name: others });
  const form = useMemo<WidgetForm>(
    () => ({
      values: () => getValues(),
      set: (name, value) => setValue(name, value, { shouldDirty: true, shouldTouch: true }),
      error: (name) => {
        const message = (otherErrors[name] as { message?: string } | undefined)?.message;
        if (!message) return undefined;
        const decoded = decodeMessage(message);
        return t(decoded.key, decoded.params);
      },
      record,
    }),
    [getValues, setValue, otherErrors, t, record],
  );

  // Re-render for rule changes only when a field the rules read changes.
  const dependencies = ruleDependencies(rules?.filter((rule) => rule.field === view.name));
  useWatch({ control, name: dependencies });
  const state = fieldState(rules, view.name, getValues());

  const meta = widgetMeta[view.widget];
  let Widget = widgets[view.widget];
  if (!Widget) {
    // A schema written for a newer package, or a project widget that was not registered.
    console.error(
      `ftg: unknown widget "${view.widget}" (field "${view.name}"). Falling back to "text". Register it in <FtgProvider widgets> or upgrade ftg.`,
    );
    Widget = widgets.text;
  }
  if (!state.visible || meta?.hidden || !Widget) return null;

  const id = `${idPrefix}-${view.name}`;
  const required = state.required ?? field.required;
  const ResolvedWidget = Widget;

  return (
    <Controller
      control={control}
      name={view.name}
      render={({ field: input, fieldState: status }) => {
        // A list of lines keeps an error of its own (too few lines) apart from the errors of its cells.
        const inside = status.error as unknown as { root?: { message?: string } } | undefined;
        const error = (typeof status.error?.message === "string" ? status.error.message : undefined) ?? inside?.root?.message;
        const decoded = error ? decodeMessage(error) : undefined;
        const errorId = error ? `${id}-error` : undefined;
        const helpId = view.help ? `${id}-help` : undefined;
        return (
          <div className={`flex flex-col gap-2 ${spanClass[view.span ?? 1] ?? ""}`} data-ftg-field={view.name}>
            <ui.Label htmlFor={id}>
              {t(view.label)}
              {required ? (
                <span aria-hidden="true" className="text-destructive">
                  {" *"}
                </span>
              ) : null}
            </ui.Label>
            <ResolvedWidget
              id={id}
              name={view.name}
              field={field}
              view={view}
              value={input.value}
              onChange={input.onChange}
              onBlur={input.onBlur}
              disabled={state.disabled || locked === true}
              invalid={Boolean(status.error)}
              describedBy={[errorId, helpId].filter(Boolean).join(" ") || undefined}
              options={options}
              optionsLoading={loading}
              ui={ui}
              t={t}
              locale={locale}
              errors={status.error}
              registry={registry}
              form={form}
            />
            {view.help ? (
              <p id={helpId} className="text-sm text-muted-foreground">
                {t(view.help)}
              </p>
            ) : null}
            {decoded ? (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {t(decoded.key, decoded.params)}
              </p>
            ) : null}
          </div>
        );
      }}
    />
  );
}
