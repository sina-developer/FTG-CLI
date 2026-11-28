import { freshEmpty } from "../../core/form-values";
import type { FieldDef, LineColumnView } from "../../core/types";
import { decodeMessage } from "../../core/zod";
import { evaluate } from "../../form/rules";
import { cellValue, formatNumber, moneyOf, moveLine, withComputed, type Line } from "../line-items/lines";
import { widgetMetaByName } from "../metas";
import { useColumnOptions } from "../options";
import type { WidgetProps } from "../types";

type CellError = { message?: string };

/** One field per field of an item, for a view that lists none. */
function defaultColumns(fields: Record<string, FieldDef>): LineColumnView[] {
  return Object.entries(fields).map(([name, field]) => ({
    name,
    widget: field.type === "boolean" ? "switch" : field.type === "integer" || field.type === "number" ? "number" : field.type === "enum" ? "select" : field.type === "date" ? "date" : "text",
    label: { key: name, default: name },
  }));
}

export function Widget(props: WidgetProps) {
  const { ui, t, view, field, locale, disabled } = props;
  const fields = field.items?.fields ?? {};
  const metas = props.registry?.metas ?? widgetMetaByName;
  const all = view.columns ?? defaultColumns(fields);
  // A hidden field (an item's own ID) stays in the item and is sent with it; it is just not drawn.
  const columns = all.filter((column) => !metas[column.widget]?.hidden);
  const items = Array.isArray(props.value) ? (props.value as Line[]) : [];
  const errors = Array.isArray(props.errors) ? (props.errors as (Record<string, CellError> | undefined)[]) : [];
  const options = useColumnOptions(columns, fields, props.registry?.dataSources, t);
  const widgets = props.registry?.widgets ?? {};

  const emptyItem = (): Line => {
    const item: Line = {};
    for (const column of all) {
      if (column.compute) continue;
      item[column.name] = freshEmpty(metas[column.widget]?.empty ?? "");
    }
    return withComputed(all, fields, item);
  };
  const change = (index: number, name: string, value: unknown) =>
    props.onChange(items.map((item, position) => (position === index ? withComputed(all, fields, { ...item, [name]: value }) : item)));
  const add = () => props.onChange([...items, emptyItem()]);
  const remove = (index: number) => props.onChange(items.filter((_item, position) => position !== index));
  const reorder = view.options?.reorder === true && !disabled;
  const move = (from: number, to: number) => props.onChange(moveLine(items, from, to));

  const atMost = field.maxItems !== undefined && items.length >= field.maxItems;
  const atLeast = field.minItems !== undefined && items.length <= field.minItems;

  return (
    // The same marks as a grid of lines, so tests and server errors find items the same way.
    <div className="flex flex-col gap-3" data-ftg-lines={props.name} data-ftg-widget="repeater">
      <div id={props.id} tabIndex={-1} aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy} className="flex flex-col gap-3 rounded-md outline-none aria-[invalid]:ring-1 aria-[invalid]:ring-destructive">
        {items.length === 0 ? <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{t("ftg.repeater.empty")}</p> : null}
        {items.map((item, index) => (
          <div key={index} role="group" aria-label={t("ftg.repeater.item", { line: index + 1 })} className="rounded-md border" data-ftg-line={index}>
            <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
              <span className="text-sm font-medium">{t("ftg.repeater.item", { line: index + 1 })}</span>
              {reorder ? (
                <span className="ms-auto flex items-center" data-ftg-line-order>
                  <button type="button" className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" disabled={index === 0} aria-label={t("ftg.lines.moveUp", { line: index + 1 })} onClick={() => move(index, index - 1)}>
                    <span aria-hidden="true">↑</span>
                  </button>
                  <button type="button" className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" disabled={index === items.length - 1} aria-label={t("ftg.lines.moveDown", { line: index + 1 })} onClick={() => move(index, index + 1)}>
                    <span aria-hidden="true">↓</span>
                  </button>
                </span>
              ) : null}
              <ui.Button type="button" variant="ghost" size="icon" className="size-8" disabled={disabled || atLeast} aria-label={t("ftg.repeater.remove", { line: index + 1 })} onClick={() => remove(index)}>
                <span aria-hidden="true">×</span>
              </ui.Button>
            </div>
            <div className="grid gap-3 p-3 md:grid-cols-2">
              {columns.map((column) => {
                const id = `${props.id}-${index}-${column.name}`;
                // A field of an item can have rules of its own, decided from that item's values.
                if (column.visibleWhen && !evaluate(column.visibleWhen, item)) return null;
                const off = disabled || (column.disabledWhen ? evaluate(column.disabledWhen, item) : false);
                const wide = metas[column.widget]?.wide || column.widget === "textarea" || (column.span ?? 1) > 1;
                if (column.compute) {
                  const value = cellValue(column, item);
                  return (
                    <div key={column.name} className="flex flex-col gap-2" data-ftg-cell={column.name}>
                      <span className="text-sm font-medium">{t(column.label)}</span>
                      <span className="py-2 text-sm tabular-nums">{typeof value === "number" ? formatNumber(value, moneyOf(column, fields), locale) : "—"}</span>
                    </div>
                  );
                }
                const Field = widgets[column.widget] ?? widgets.text;
                const message = errors[index]?.[column.name]?.message;
                const decoded = message ? decodeMessage(message) : undefined;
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
                        name={`${props.name}.${index}.${column.name}`}
                        field={fields[column.name] ?? { type: "string", required: false }}
                        view={column}
                        value={item[column.name] ?? metas[column.widget]?.empty ?? ""}
                        onChange={(value) => change(index, column.name, value)}
                        // Leaving one field does not check the whole list: errors show on submit, then follow what is typed.
                        onBlur={() => undefined}
                        disabled={off}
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
          </div>
        ))}
      </div>
      <div data-ftg-add-line>
        <ui.Button type="button" variant="outline" size="sm" disabled={disabled || atMost} onClick={add}>
          {t("ftg.repeater.add")}
        </ui.Button>
      </div>
    </div>
  );
}
