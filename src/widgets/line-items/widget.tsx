import { freshEmpty } from "../../core/form-values";
import type { FieldDef, LineColumnView } from "../../core/types";
import { useRef } from "react";
import { decodeMessage } from "../../core/zod";
import { evaluate } from "../../form/rules";
import { widgetMetaByName } from "../metas";
import { useColumnOptions } from "../options";
import type { WidgetProps } from "../types";
import { cellValue, columnTotal, formatNumber, moneyOf, moveLine, withComputed, type Line } from "./lines";

type CellError = { message?: string };

/** One column per field of a line, for a field whose view lists none. */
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
  // A hidden column (a line's own ID, say) stays in the line and is sent with it; it is just not drawn.
  const columns = all.filter((column) => !metas[column.widget]?.hidden);
  const lines = Array.isArray(props.value) ? (props.value as Line[]) : [];
  const errors = Array.isArray(props.errors) ? (props.errors as (Record<string, CellError> | undefined)[]) : [];
  const options = useColumnOptions(columns, fields, props.registry?.dataSources, t);
  const widgets = props.registry?.widgets ?? {};

  const emptyLine = (): Line => {
    const line: Line = {};
    for (const column of all) {
      if (column.compute) continue;
      line[column.name] = freshEmpty(metas[column.widget]?.empty ?? "");
    }
    return withComputed(all, fields, line);
  };
  const change = (index: number, name: string, value: unknown) =>
    props.onChange(lines.map((line, position) => (position === index ? withComputed(all, fields, { ...line, [name]: value }) : line)));
  const add = () => props.onChange([...lines, emptyLine()]);
  const remove = (index: number) => props.onChange(lines.filter((_line, position) => position !== index));
  // The order of the lines is theirs to change when the view says so: by the arrows, or by dragging a line.
  const reorder = view.options?.reorder === true && !disabled;
  const dragged = useRef<number | undefined>(undefined);
  const move = (from: number, to: number) => props.onChange(moveLine(lines, from, to));

  const atMost = field.maxItems !== undefined && lines.length >= field.maxItems;
  const atLeast = field.minItems !== undefined && lines.length <= field.minItems;
  const totals = columns.some((column) => column.aggregate);
  const firstTotal = columns.findIndex((column) => column.aggregate);
  const alignEnd = (column: LineColumnView) => Boolean(column.compute) || fields[column.name]?.type === "integer" || fields[column.name]?.type === "number";

  return (
    <div className="flex flex-col gap-2" data-ftg-lines={props.name}>
      <div id={props.id} tabIndex={-1} aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy} className="overflow-x-auto rounded-md border outline-none aria-[invalid]:border-destructive">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-start">
              {reorder ? (
                <th scope="col" className="w-14 px-1 py-2">
                  <span className="sr-only">{t("ftg.lines.order")}</span>
                </th>
              ) : null}
              {columns.map((column) => (
                <th key={column.name} scope="col" style={column.width ? { width: column.width } : undefined} className={`px-2 py-2 font-medium ${alignEnd(column) ? "text-end" : "text-start"}`}>
                  {t(column.label)}
                  {fields[column.name]?.required && !column.compute ? (
                    <span aria-hidden="true" className="text-destructive">
                      {" *"}
                    </span>
                  ) : null}
                </th>
              ))}
              <th scope="col" className="w-10 px-2 py-2">
                <span className="sr-only">{t("ftg.lines.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (reorder ? 2 : 1)} className="px-2 py-6 text-center text-muted-foreground">
                  {t("ftg.lines.empty")}
                </td>
              </tr>
            ) : null}
            {lines.map((line, index) => (
              <tr
                key={index}
                className="border-b align-top last:border-b-0"
                data-ftg-line={index}
                draggable={reorder || undefined}
                onDragStart={reorder ? () => (dragged.current = index) : undefined}
                onDragOver={reorder ? (event) => event.preventDefault() : undefined}
                onDrop={
                  reorder
                    ? (event) => {
                        event.preventDefault();
                        if (dragged.current !== undefined) move(dragged.current, index);
                        dragged.current = undefined;
                      }
                    : undefined
                }
              >
                {reorder ? (
                  <td className="px-1 py-1.5 whitespace-nowrap" data-ftg-line-order>
                    <button type="button" className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" disabled={index === 0} aria-label={t("ftg.lines.moveUp", { line: index + 1 })} onClick={() => move(index, index - 1)}>
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button type="button" className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" disabled={index === lines.length - 1} aria-label={t("ftg.lines.moveDown", { line: index + 1 })} onClick={() => move(index, index + 1)}>
                      <span aria-hidden="true">↓</span>
                    </button>
                  </td>
                ) : null}
                {columns.map((column) => {
                  const id = `${props.id}-${index}-${column.name}`;
                  const label = t("ftg.lines.cell", { column: t(column.label), line: index + 1 });
                  // A column can have rules of its own, decided for each line from that line's values.
                  if (column.visibleWhen && !evaluate(column.visibleWhen, line)) return <td key={column.name} className="px-2 py-1.5" data-ftg-cell={column.name} data-ftg-cell-hidden="" />;
                  const off = disabled || (column.disabledWhen ? evaluate(column.disabledWhen, line) : false);
                  if (column.compute) {
                    const value = cellValue(column, line);
                    return (
                      <td key={column.name} className="px-2 py-3 text-end tabular-nums" data-ftg-cell={column.name} aria-label={label}>
                        {typeof value === "number" ? formatNumber(value, moneyOf(column, fields), locale) : "—"}
                      </td>
                    );
                  }
                  const Cell = widgets[column.widget] ?? widgets.text;
                  const message = errors[index]?.[column.name]?.message;
                  const decoded = message ? decodeMessage(message) : undefined;
                  const errorId = decoded ? `${id}-error` : undefined;
                  const control = Cell ? (
                    <Cell
                      id={id}
                      name={`${props.name}.${index}.${column.name}`}
                      field={fields[column.name] ?? { type: "string", required: false }}
                      view={column}
                      value={line[column.name] ?? metas[column.widget]?.empty ?? ""}
                      onChange={(value) => change(index, column.name, value)}
                      // Leaving one cell does not check the whole list: errors show on submit, then follow what is typed.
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
                  ) : null;
                  return (
                    <td key={column.name} className="px-2 py-1.5" data-ftg-cell={column.name}>
                      {/* The column heading is the visible label; each control also gets a name of its own for screen readers. */}
                      {column.widget === "radio" ? (
                        <div role="group" aria-label={label}>
                          {control}
                        </div>
                      ) : (
                        <label className="block">
                          <span className="sr-only">{label}</span>
                          {control}
                        </label>
                      )}
                      {decoded ? (
                        <p id={errorId} role="alert" className="pt-1 text-xs text-destructive">
                          {t(decoded.key, decoded.params)}
                        </p>
                      ) : null}
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-end">
                  <ui.Button type="button" variant="ghost" size="icon" className="size-8" disabled={disabled || atLeast} aria-label={t("ftg.lines.remove", { line: index + 1 })} onClick={() => remove(index)}>
                    <span aria-hidden="true">×</span>
                  </ui.Button>
                </td>
              </tr>
            ))}
          </tbody>
          {totals && lines.length > 0 ? (
            <tfoot data-ftg-lines-total>
              <tr className="border-t bg-muted/40 font-medium">
                {reorder ? <td /> : null}
                {columns.map((column, index) => {
                  const total = columnTotal(column, lines);
                  return (
                    <td key={column.name} className={`px-2 py-2 tabular-nums ${column.aggregate ? "text-end" : "text-start"}`} data-ftg-total={column.aggregate ? column.name : undefined}>
                      {column.aggregate ? (total === undefined ? "—" : formatNumber(total, column.aggregate === "count" ? undefined : moneyOf(column, fields), locale)) : index === 0 && firstTotal > 0 ? t("ftg.lines.total") : null}
                    </td>
                  );
                })}
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <div data-ftg-add-line>
        <ui.Button type="button" variant="outline" size="sm" disabled={disabled || atMost} onClick={add}>
          {t("ftg.lines.add")}
        </ui.Button>
      </div>
    </div>
  );
}
