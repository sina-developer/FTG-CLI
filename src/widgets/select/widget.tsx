import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  // Options are strings; a numeric field (an integer ID) gets its number back.
  const numeric = props.field.type === "integer" || props.field.type === "number";
  const placeholder = props.optionsLoading
    ? t("ftg.select.loading")
    : view.placeholder
      ? t(view.placeholder)
      : t("ftg.select.placeholder");
  return (
    <ui.Select
      value={props.value === null || props.value === undefined ? "" : String(props.value)}
      disabled={props.disabled}
      onValueChange={(value) => {
        props.onChange(numeric && value !== "" ? Number(value) : value);
        props.onBlur();
      }}
    >
      <ui.SelectTrigger
        id={props.id}
        className="w-full"
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
      >
        <ui.SelectValue placeholder={placeholder} />
      </ui.SelectTrigger>
      <ui.SelectContent>
        {props.options.map((option) => (
          <ui.SelectItem key={option.value} value={option.value}>
            {option.label}
          </ui.SelectItem>
        ))}
      </ui.SelectContent>
    </ui.Select>
  );
}
