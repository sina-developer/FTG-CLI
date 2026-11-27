import { asList, Check, fromOption } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, field } = props;
  const chosen = asList(props.value).map(String);
  const full = field.maxItems !== undefined && chosen.length >= field.maxItems;
  const toggle = (value: string, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(value);
    else next.delete(value);
    // Sent in the order the choices are listed, whatever order they were ticked in.
    const known = props.options.map((option) => option.value).filter((entry) => next.has(entry));
    const others = [...next].filter((entry) => !known.includes(entry));
    props.onChange([...known, ...others].map((entry) => fromOption(field.items, entry)));
    props.onBlur();
  };

  return (
    <div
      id={props.id}
      role="group"
      tabIndex={-1}
      className="flex flex-wrap gap-x-4 gap-y-2 outline-none"
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      data-ftg-widget="checkbox-group"
    >
      {props.options.map((option) => {
        const itemId = `${props.id}--${option.value}`;
        const checked = chosen.includes(option.value);
        return (
          <div key={option.value} className="flex items-center gap-2" data-ftg-choice={option.value}>
            <Check ui={ui} id={itemId} checked={checked} disabled={props.disabled || (full && !checked)} onChange={(next) => toggle(option.value, next)} />
            <ui.Label htmlFor={itemId} className="font-normal">
              {option.label}
            </ui.Label>
          </div>
        );
      })}
    </div>
  );
}
