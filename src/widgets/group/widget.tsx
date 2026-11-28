import type { FieldDef, LineColumnView } from "../../core/types";
import { decodeMessage } from "../../core/zod";
import { widgetMetaByName } from "../metas";
import { useColumnOptions } from "../options";
import type { WidgetProps } from "../types";

type FieldError = { message?: string };

/** One input per field of the object, for a view that lists none. */
function defaultColumns(fields: Record<string, FieldDef>): LineColumnView[] {
  return Object.entries(fields).map(([name, field]) => ({
    name,
    widget: field.type === "boolean" ? "switch" : field.type === "integer" || field.type === "number" ? "number" : field.type === "enum" ? "select" : field.type === "date" ? "date" : "text",
    label: { key: name, default: name },
  }));
}

/**
 * An object with fields of its own (an address inside a customer), drawn as a small form inside
 * the form: one input per field, described by the view's `columns` like the items of a list.
 */
export function Widget(props: WidgetProps) {
  const { ui, t, view, field, locale, disabled } = props;
  const fields = field.fields ?? {};
  const metas = props.registry?.metas ?? widgetMetaByName;
  const all = view.columns ?? defaultColumns(fields);
  // A hidden field (the object's own ID) stays in the object and is sent with it; it is just not drawn.
  const columns = all.filter((column) => !metas[column.widget]?.hidden);
  const value = props.value !== null && typeof props.value === "object" && !Array.isArray(props.value) ? (props.value as Record<string, unknown>) : {};
  const errors = props.errors !== null && typeof props.errors === "object" && !Array.isArray(props.errors) ? (props.errors as Record<string, FieldError | undefined>) : {};
  const options = useColumnOptions(columns, fields, props.registry?.dataSources, t);
  const widgets = props.registry?.widgets ?? {};

  return (
    <div
      id={props.id}
      role="group"
      tabIndex={-1}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      className="grid gap-3 rounded-md border p-3 outline-none aria-[invalid]:border-destructive md:grid-cols-2"
      data-ftg-widget="group"
      data-ftg-group={props.name}
    >
      {columns.map((column) => {
        const id = `${props.id}-${column.name}`;
        const wide = metas[column.widget]?.wide || column.widget === "textarea" || (column.span ?? 1) > 1;
        const Field = widgets[column.widget] ?? widgets.text;
        const message = errors[column.name]?.message;
        const decoded = typeof message === "string" && message ? decodeMessage(message) : undefined;
        const errorId = decoded ? `${id}-error` : undefined;
        return (
          <div key={column.name} className={`flex flex-col gap-2 ${wide ? "md:col-span-2" : ""}`} data-ftg-cell={column.name}>
            <ui.Label htmlFor={id}>
              {t(column.label)}
              {fields[column.name]?.required ? (
                <span aria-hidden="true" className="text-destructive">
                  {" *"}
                </span>
              ) : null}
            </ui.Label>
            {Field ? (
              <Field
                id={id}
                name={`${props.name}.${column.name}`}
                field={fields[column.name] ?? { type: "string", required: false }}
                view={column}
                value={value[column.name] ?? metas[column.widget]?.empty ?? ""}
                onChange={(next) => props.onChange({ ...value, [column.name]: next })}
                onBlur={props.onBlur}
                disabled={disabled}
                invalid={Boolean(decoded)}
                describedBy={errorId}
                options={options[column.name]?.options ?? []}
                optionsLoading={options[column.name]?.loading ?? false}
                ui={ui}
                t={t}
                locale={locale}
                registry={props.registry}
              />
            ) : null}
            {decoded ? (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {t(decoded.key, decoded.params)}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
