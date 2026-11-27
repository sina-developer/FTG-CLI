import { asList, Chip, fromOption } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, t, field } = props;
  const chosen = asList(props.value).map(String);
  const remaining = props.options.filter((option) => !chosen.includes(option.value));
  const labelOf = (value: string) => props.options.find((option) => option.value === value)?.label ?? value;
  const full = field.maxItems !== undefined && chosen.length >= field.maxItems;
  const set = (next: string[]) => {
    props.onChange(next.map((value) => fromOption(field.items, value)));
    props.onBlur();
  };
  const placeholder = props.optionsLoading ? t("ftg.select.loading") : remaining.length === 0 && chosen.length > 0 ? t("ftg.multi.none") : t("ftg.multi.add");

  return (
    <div className="flex flex-col gap-2" data-ftg-widget="multi-select">
      {chosen.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {chosen.map((value) => (
            <li key={value} data-ftg-chip={value}>
              <Chip ui={ui} disabled={props.disabled} removeLabel={t("ftg.multi.remove", { item: labelOf(value) })} onRemove={() => set(chosen.filter((entry) => entry !== value))}>
                {labelOf(value)}
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
      {/* The dropdown never holds a value of its own: picking an item adds it to the list above. */}
      <ui.Select value="" disabled={props.disabled || full || remaining.length === 0} onValueChange={(value) => value !== "" && !chosen.includes(value) && set([...chosen, value])}>
        <ui.SelectTrigger id={props.id} className="w-full" aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy}>
          <ui.SelectValue placeholder={placeholder} />
        </ui.SelectTrigger>
        <ui.SelectContent>
          {remaining.map((option) => (
            <ui.SelectItem key={option.value} value={option.value}>
              {option.label}
            </ui.SelectItem>
          ))}
        </ui.SelectContent>
      </ui.Select>
    </div>
  );
}
