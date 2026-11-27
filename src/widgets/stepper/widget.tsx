import { NumberInput } from "../number/number-input";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, t, field, view } = props;
  const step = typeof view.options?.step === "number" && view.options.step > 0 ? view.options.step : 1;
  const value = typeof props.value === "number" && !Number.isNaN(props.value) ? props.value : undefined;
  const min = field.minimum;
  const max = field.maximum;
  const move = (direction: 1 | -1) => {
    // From nothing, the first step lands on the lowest value allowed (or on the step itself).
    const from = value ?? (direction === 1 ? (min ?? 0) - step : (min ?? 0) + step);
    let next = Math.round((from + direction * step) * 1e6) / 1e6;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    props.onChange(next);
    props.onBlur();
  };

  return (
    <div className="flex items-center gap-2" data-ftg-widget="stepper">
      <ui.Button type="button" variant="outline" size="icon" disabled={props.disabled || (value !== undefined && min !== undefined && value <= min)} aria-label={t("ftg.stepper.decrease")} onClick={() => move(-1)}>
        <span aria-hidden="true">−</span>
      </ui.Button>
      <div className="w-24">
        <NumberInput {...props} />
      </div>
      <ui.Button type="button" variant="outline" size="icon" disabled={props.disabled || (value !== undefined && max !== undefined && value >= max)} aria-label={t("ftg.stepper.increase")} onClick={() => move(1)}>
        <span aria-hidden="true">+</span>
      </ui.Button>
    </div>
  );
}
