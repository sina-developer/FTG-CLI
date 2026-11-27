import { normalizeDigits } from "../../core/normalize";
import type { WidgetProps } from "../types";

/**
 * Text as a slug: letters and digits of any language, dashes between words. While typing, a
 * dash at the end is kept (the next word is coming); `done` takes it off.
 */
export function slugify(text: string, done = false): string {
  const slug = normalizeDigits(text)
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}-]+/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-/, "");
  return done ? slug.replace(/-$/, "") : slug;
}

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  const text = typeof props.value === "string" ? props.value : "";
  return (
    <ui.Input
      id={props.id}
      name={props.name}
      type="text"
      dir="ltr"
      autoComplete="off"
      value={text}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.onChange(slugify(event.target.value))}
      onBlur={() => {
        const done = slugify(text, true);
        if (done !== text) props.onChange(done);
        props.onBlur();
      }}
    />
  );
}
