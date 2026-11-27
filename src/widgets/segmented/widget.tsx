import { fromOption } from "../shared";
import type { WidgetProps } from "../types";

const base = "rounded-sm px-3 py-1 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

export function Widget(props: WidgetProps) {
  const { field, options } = props;
  const current = props.value === null || props.value === undefined ? "" : String(props.value);
  const report = (value: string) => {
    props.onChange(fromOption(field, value));
    props.onBlur();
  };

  return (
    <div
      id={props.id}
      role="radiogroup"
      tabIndex={-1}
      className="inline-flex w-fit flex-wrap gap-1 rounded-md bg-muted p-1 outline-none aria-[invalid]:ring-1 aria-[invalid]:ring-destructive"
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      data-ftg-widget="segmented"
    >
      {options.map((option) => {
        const active = option.value === current;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={props.disabled}
            data-ftg-choice={option.value}
            className={`${base} ${active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            onClick={() => report(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
