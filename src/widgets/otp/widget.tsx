import { normalizeDigits } from "../../core/normalize";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, t, view, field } = props;
  const wanted = typeof view.options?.length === "number" ? view.options.length : (field.maxLength ?? 6);
  const length = Math.max(1, Math.min(12, Math.round(wanted)));
  const digitsOnly = view.options?.kind !== "any";
  const chars = Array.from(typeof props.value === "string" ? props.value : "").slice(0, length);
  const clean = (text: string) => Array.from(normalizeDigits(text)).filter((char) => (digitsOnly ? /\d/.test(char) : /\S/.test(char)));
  const boxId = (index: number) => (index === 0 ? props.id : `${props.id}--${index}`);
  const focus = (index: number) => {
    const box = document.getElementById(boxId(Math.max(0, Math.min(length - 1, index))));
    if (box instanceof HTMLInputElement) {
      box.focus();
      box.select();
    }
  };

  /** Puts typed (or pasted) characters in from one box on, and moves to the box after them. */
  const write = (index: number, typed: string[]) => {
    const next = [...chars];
    typed.slice(0, length - index).forEach((char, offset) => {
      next[index + offset] = char;
    });
    props.onChange(next.join(""));
    focus(index + typed.length);
  };

  return (
    <div className="flex gap-2" dir="ltr" data-ftg-widget="otp">
      {Array.from({ length }, (_box, index) => (
        <ui.Input
          key={index}
          id={boxId(index)}
          type="text"
          inputMode={digitsOnly ? "numeric" : "text"}
          autoComplete={index === 0 ? "one-time-code" : "off"}
          className="w-10 px-0 text-center"
          value={chars[index] ?? ""}
          disabled={props.disabled}
          aria-label={t("ftg.otp.box", { position: index + 1, length })}
          aria-invalid={props.invalid || undefined}
          aria-describedby={index === 0 ? props.describedBy : undefined}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            // The box holds one character: whatever arrives beyond it (a paste, a filled box typed over) goes on to the next boxes.
            const typed = clean(event.target.value);
            const fresh = typed.length > 1 && typed[0] === chars[index] ? typed.slice(1) : typed;
            if (fresh.length === 0) {
              // Cleared: the character goes, the boxes after it keep their place.
              if (event.target.value === "" && chars[index] !== undefined) props.onChange(chars.filter((_char, position) => position !== index).join(""));
              return;
            }
            write(index, fresh);
          }}
          onKeyDown={(event) => {
            if (event.key === "Backspace" && (chars[index] ?? "") === "" && index > 0) {
              event.preventDefault();
              props.onChange(chars.slice(0, index - 1).join(""));
              focus(index - 1);
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              focus(index - 1);
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              focus(index + 1);
            }
          }}
          onPaste={(event) => {
            const pasted = clean(event.clipboardData.getData("text"));
            if (pasted.length === 0) return;
            event.preventDefault();
            write(index, pasted);
          }}
          onBlur={index === length - 1 ? props.onBlur : undefined}
        />
      ))}
    </div>
  );
}
