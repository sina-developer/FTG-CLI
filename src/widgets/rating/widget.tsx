import { partButton } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { field, view, t } = props;
  const most = typeof view.options?.max === "number" ? view.options.max : (field.maximum ?? 5);
  const max = Math.max(1, Math.min(10, Math.round(most)));
  const value = typeof props.value === "number" && !Number.isNaN(props.value) ? props.value : 0;
  const report = (next: number) => {
    // The same star again takes the rating back.
    props.onChange(next === value ? null : next);
    props.onBlur();
  };

  return (
    <div
      id={props.id}
      role="radiogroup"
      tabIndex={-1}
      className="inline-flex w-fit gap-0.5 outline-none"
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      data-ftg-widget="rating"
    >
      {Array.from({ length: max }, (_star, index) => index + 1).map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-checked={star === value}
          aria-label={t("ftg.rating.of", { value: star, max })}
          disabled={props.disabled}
          data-ftg-choice={star}
          className={`${partButton} size-8 text-xl leading-none ${star <= value ? "text-primary" : "text-muted-foreground/40 hover:text-muted-foreground"}`}
          onClick={() => report(star)}
        >
          <span aria-hidden="true">{star <= value ? "★" : "☆"}</span>
        </button>
      ))}
    </div>
  );
}
