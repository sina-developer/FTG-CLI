import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui } = props;
  return (
    <ui.Switch
      id={props.id}
      checked={props.value === true}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onCheckedChange={(checked) => {
        props.onChange(checked);
        props.onBlur();
      }}
    />
  );
}
