import { useState } from "react";
import { parseNumber } from "../../core/normalize";
import { asList, Chip } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, t, view, field } = props;
  const [text, setText] = useState("");
  const tags = asList(props.value);
  const numeric = field.items?.type === "integer" || field.items?.type === "number";
  const full = field.maxItems !== undefined && tags.length >= field.maxItems;

  /** Adds what was typed (several at once when pasted with commas). Returns what could not be added. */
  const add = (input: string): string => {
    const next = [...tags];
    const rejected: string[] = [];
    for (const part of input.split(/[,،\n]/).map((entry) => entry.trim()).filter(Boolean)) {
      const value = numeric ? parseNumber(part) : part;
      if (value === null || (field.maxItems !== undefined && next.length >= field.maxItems)) rejected.push(part);
      else if (!next.some((entry) => String(entry) === String(value))) next.push(value);
    }
    if (next.length !== tags.length) props.onChange(next);
    return rejected.join(", ");
  };
  const remove = (index: number) => props.onChange(tags.filter((_tag, position) => position !== index));

  return (
    <div className="flex flex-col gap-2" data-ftg-widget="tags">
      {tags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag, index) => (
            <li key={String(tag)} data-ftg-chip={String(tag)}>
              <Chip ui={ui} disabled={props.disabled} removeLabel={t("ftg.multi.remove", { item: String(tag) })} onRemove={() => remove(index)}>
                {String(tag)}
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
      <ui.Input
        id={props.id}
        name={props.name}
        type="text"
        inputMode={numeric ? "decimal" : "text"}
        value={text}
        placeholder={view.placeholder ? t(view.placeholder) : t("ftg.tags.placeholder")}
        disabled={props.disabled || full}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onChange={(event) => {
          const next = event.target.value;
          // A comma (or a pasted list) ends a value.
          setText(/[,،\n]/.test(next) ? add(next) : next);
        }}
        // Enter adds the value instead of sending the form; Backspace in an empty box takes the last one out.
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            setText(add(text));
          } else if (event.key === "Backspace" && text === "" && tags.length > 0) remove(tags.length - 1);
        }}
        onBlur={() => {
          // What was typed and not confirmed still counts: it is not lost when the form is sent.
          if (text.trim() !== "") setText(add(text));
          props.onBlur();
        }}
      />
    </div>
  );
}
