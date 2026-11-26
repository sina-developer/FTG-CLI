import { useEffect, useState } from "react";
import { parseNumber } from "../../core/normalize";
import type { WidgetProps } from "../types";

/**
 * Keeps what the user typed as text and reports a number (or null) to the form.
 * Shared by the number and money widgets.
 */
export function NumberInput(props: WidgetProps) {
  const { ui, view, t } = props;
  const [text, setText] = useState(props.value == null ? "" : String(props.value));

  // Follow outside changes (prefill, reset) without fighting what is being typed.
  useEffect(() => {
    const current = text.trim() === "" ? null : (parseNumber(text) ?? Number.NaN);
    if (!Object.is(current, props.value ?? null)) setText(props.value == null ? "" : String(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  return (
    <ui.Input
      id={props.id}
      name={props.name}
      type="text"
      inputMode={props.field.type === "integer" ? "numeric" : "decimal"}
      dir="ltr"
      value={text}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        // Unparseable text is reported as NaN so validation flags it instead of dropping it.
        props.onChange(next.trim() === "" ? null : (parseNumber(next) ?? Number.NaN));
      }}
      onBlur={props.onBlur}
    />
  );
}
