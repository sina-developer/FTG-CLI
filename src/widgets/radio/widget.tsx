import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui } = props;
  const numeric = props.field.type === "integer" || props.field.type === "number";
  return (
    <ui.RadioGroup
      id={props.id}
      className="flex flex-wrap gap-4"
      value={props.value === null || props.value === undefined ? "" : String(props.value)}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onValueChange={(value) => {
        props.onChange(numeric && value !== "" ? Number(value) : value);
        props.onBlur();
      }}
    >
      {props.options.map((option) => {
        const itemId = props.id + "-" + option.value;
        return (
          <div key={option.value} className="flex items-center gap-2">
            <ui.RadioGroupItem value={option.value} id={itemId} />
            <ui.Label htmlFor={itemId} className="font-normal">
              {option.label}
            </ui.Label>
          </div>
        );
      })}
    </ui.RadioGroup>
  );
}
