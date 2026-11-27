import { asList, fromOption } from "../shared";
import type { Option, WidgetProps } from "../types";

const item =
  "w-full rounded-sm px-2 py-1.5 text-start text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

export function Widget(props: WidgetProps) {
  const { ui, t, field } = props;
  const chosen = asList(props.value).map(String);
  const available = props.options.filter((option) => !chosen.includes(option.value));
  // Chosen items keep the order they were picked in; one the list no longer offers is still shown.
  const picked: Option[] = chosen.map((value) => props.options.find((option) => option.value === value) ?? { value, label: value });
  const room = field.maxItems === undefined ? Number.POSITIVE_INFINITY : field.maxItems - chosen.length;
  const set = (next: string[]) => {
    props.onChange(next.map((value) => fromOption(field.items, value)));
    props.onBlur();
  };

  const side = (name: "available" | "chosen", title: string, options: Option[], move: (value: string) => void, all: { label: string; run: () => void; disabled: boolean }, blocked: boolean) => (
    <div className="flex flex-col rounded-md border" data-ftg-side={name}>
      <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="text-sm font-medium">{`${title} (${options.length})`}</span>
        <ui.Button type="button" variant="ghost" size="sm" disabled={props.disabled || all.disabled} onClick={all.run}>
          {all.label}
        </ui.Button>
      </div>
      <ul className="flex max-h-56 min-h-24 flex-col gap-0.5 overflow-y-auto p-1">
        {options.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">{props.optionsLoading ? t("ftg.select.loading") : t("ftg.transfer.none")}</li> : null}
        {options.map((option) => (
          <li key={option.value}>
            <button type="button" className={item} disabled={props.disabled || blocked} data-ftg-item={option.value} onClick={() => move(option.value)}>
              {option.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div
      id={props.id}
      tabIndex={-1}
      className="grid gap-3 outline-none md:grid-cols-2"
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      data-ftg-widget="transfer-list"
    >
      {side(
        "available",
        t("ftg.transfer.available"),
        available,
        (value) => set([...chosen, value]),
        { label: t("ftg.transfer.addAll"), run: () => set([...chosen, ...available.slice(0, room).map((option) => option.value)]), disabled: available.length === 0 || room <= 0 },
        room <= 0,
      )}
      {side(
        "chosen",
        t("ftg.transfer.chosen"),
        picked,
        (value) => set(chosen.filter((entry) => entry !== value)),
        { label: t("ftg.transfer.removeAll"), run: () => set([]), disabled: chosen.length === 0 },
        false,
      )}
    </div>
  );
}
