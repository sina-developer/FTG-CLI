import type { WidgetProps } from "../types";

const numberOf = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export function Widget(props: WidgetProps) {
  const { field, view, locale } = props;
  const min = field.minimum ?? numberOf(view.options?.min) ?? 0;
  const max = field.maximum ?? numberOf(view.options?.max) ?? 100;
  const step = numberOf(view.options?.step) ?? (field.type === "integer" ? 1 : (max - min) / 100);
  const value = numberOf(props.value);

  return (
    <div className="flex items-center gap-3" data-ftg-widget="slider">
      <input
        id={props.id}
        name={props.name}
        type="range"
        className="h-2 w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
        min={min}
        max={max}
        step={step}
        // Nothing chosen yet: the handle rests at the start and the field stays empty until it is moved.
        value={value ?? min}
        disabled={props.disabled}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onChange={(event) => props.onChange(Number(event.target.value))}
        // A click or a key on the resting handle takes the value it shows: without this, the lowest
        // value could never be chosen (the handle is already there, so nothing "changes").
        onClick={(event) => value === undefined && props.onChange(Number(event.currentTarget.value))}
        onKeyUp={(event) => value === undefined && props.onChange(Number(event.currentTarget.value))}
        onBlur={props.onBlur}
      />
      <output htmlFor={props.id} className="min-w-10 text-end text-sm tabular-nums text-muted-foreground" data-ftg-slider-value>
        {value === undefined ? "—" : new Intl.NumberFormat(locale).format(value)}
      </output>
    </div>
  );
}
