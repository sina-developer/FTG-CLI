import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  const text = typeof props.value === "string" ? props.value : "";
  // The picker only understands six hex digits; anything else typed shows as black until it is one.
  const hex = /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : "#000000";

  return (
    <div className="flex items-center gap-2" data-ftg-widget="color">
      <input
        type="color"
        className="size-9 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed disabled:opacity-50"
        value={hex}
        disabled={props.disabled}
        aria-label={t("ftg.color.pick")}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={props.onBlur}
      />
      <ui.Input
        id={props.id}
        name={props.name}
        type="text"
        dir="ltr"
        maxLength={7}
        autoComplete="off"
        value={text}
        placeholder={view.placeholder ? t(view.placeholder) : "#000000"}
        disabled={props.disabled}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onChange={(event) => props.onChange(event.target.value.trim())}
        onBlur={props.onBlur}
      />
    </div>
  );
}
