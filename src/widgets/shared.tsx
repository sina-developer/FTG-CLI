import type { FtgInputProps } from "../core/ui-contract";
import type { WidgetProps } from "./types";

/** Shared body of the single-line input widgets. Each widget passes only what differs. */
export function InputWidget({
  props,
  ...input
}: { props: WidgetProps } & Pick<FtgInputProps, "type" | "inputMode" | "autoComplete" | "dir">) {
  const { ui, view, t } = props;
  return (
    <ui.Input
      {...input}
      id={props.id}
      name={props.name}
      value={typeof props.value === "string" || typeof props.value === "number" ? props.value : ""}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.onChange(event.target.value)}
      onBlur={props.onBlur}
    />
  );
}
