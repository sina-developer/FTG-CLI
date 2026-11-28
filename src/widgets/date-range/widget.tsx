import type { WidgetProps } from "../types";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Two days as one control. The field this widget is on is the first day; the last day is
 * another field of the same form, named in `options.end`, which has a `hidden` view of its own so
 * that it is part of the form and of what is sent.
 */
export function Widget(props: WidgetProps) {
  const { ui, t, view, form } = props;
  const end = typeof view.options?.end === "string" ? view.options.end : undefined;
  const start = text(props.value);
  const last = end && form ? text(form.values()[end]) : "";
  const endError = end ? form?.error(end) : undefined;
  const endId = `${props.id}-end`;
  const errorId = endError ? `${endId}-error` : undefined;

  return (
    <div className="flex flex-col gap-2" data-ftg-widget="date-range">
      <div className="flex flex-wrap items-center gap-2">
        <ui.Input
          id={props.id}
          name={props.name}
          type="date"
          className="w-auto min-w-36 flex-1"
          value={start}
          max={last || undefined}
          disabled={props.disabled}
          aria-label={t("ftg.range.start")}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
          onChange={(event) => props.onChange(event.target.value)}
          onBlur={props.onBlur}
        />
        <span aria-hidden="true" className="text-muted-foreground">
          –
        </span>
        <ui.Input
          id={endId}
          name={end}
          type="date"
          className="w-auto min-w-36 flex-1"
          value={last}
          min={start || undefined}
          // Without the form around it (inside a grid of lines) there is no second field to fill.
          disabled={props.disabled || !end || !form}
          aria-label={t("ftg.range.end")}
          aria-invalid={Boolean(endError) || undefined}
          aria-describedby={errorId}
          onChange={(event) => end && form?.set(end, event.target.value)}
          onBlur={props.onBlur}
        />
      </div>
      {endError ? (
        <p id={errorId} role="alert" className="text-sm text-destructive" data-ftg-range-end-error>
          {endError}
        </p>
      ) : null}
    </div>
  );
}
