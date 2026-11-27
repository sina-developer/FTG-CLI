import { useLayoutEffect, useMemo, useRef } from "react";
import type { WidgetProps } from "../types";
import { caretAfter, fitRaw, formatMask, maskHint, parseMask, unmask } from "./mask";

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  const pattern = typeof view.options?.mask === "string" ? view.options.mask : "";
  const mask = useMemo(() => parseMask(pattern), [pattern]);
  // What the field keeps: the typed characters alone, or the text as it is shown.
  const keepMask = view.options?.send === "masked";
  const stored = typeof props.value === "string" ? props.value : "";
  const raw = pattern === "" ? stored : keepMask ? unmask(mask, stored) : fitRaw(mask, stored);
  const shown = pattern === "" ? stored : formatMask(mask, raw);

  // After a change the box is rewritten, which would throw the caret to the end: it is put back
  // behind the character that was just typed.
  const caret = useRef<{ element: HTMLInputElement; position: number } | null>(null);
  useLayoutEffect(() => {
    const pending = caret.current;
    caret.current = null;
    if (pending && document.activeElement === pending.element) {
      try {
        pending.element.setSelectionRange(pending.position, pending.position);
      } catch {
        // An input type that has no selection.
      }
    }
  });

  return (
    <ui.Input
      id={props.id}
      name={props.name}
      type="text"
      dir="ltr"
      autoComplete="off"
      value={shown}
      placeholder={view.placeholder ? t(view.placeholder) : pattern === "" ? undefined : maskHint(mask)}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => {
        const element = event.target;
        if (pattern === "") {
          props.onChange(element.value);
          return;
        }
        const next = unmask(mask, element.value);
        const formatted = formatMask(mask, next);
        const before = unmask(mask, element.value.slice(0, element.selectionStart ?? element.value.length));
        caret.current = { element, position: caretAfter(mask, formatted, Array.from(before).length) };
        props.onChange(keepMask ? formatted : next);
      }}
      onBlur={props.onBlur}
    />
  );
}
