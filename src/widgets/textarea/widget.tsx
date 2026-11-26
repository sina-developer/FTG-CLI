import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  return (
    <ui.Textarea
      id={props.id}
      name={props.name}
      rows={typeof view.options?.rows === "number" ? view.options.rows : 4}
      value={typeof props.value === "string" ? props.value : ""}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.onChange(event.target.value)}
      onBlur={props.onBlur}
    />
  );
}
