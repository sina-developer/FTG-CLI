import { useState } from "react";
import { Widget as Lookup } from "../lookup/widget";
import { useSearch } from "../search";
import { fromOption, partButton } from "../shared";
import type { Option, WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui } = props;
  // A kit without a dialog (a project that only has forms) gets the search box in place.
  if (!ui.Dialog || !ui.DialogContent || !ui.DialogHeader || !ui.DialogTitle) return <Lookup {...props} />;
  return <Picker {...props} />;
}

function Picker(props: WidgetProps) {
  const { ui, t, view, field } = props;
  const [open, setOpen] = useState(false);
  const search = useSearch(props);
  const chosen = props.value === null || props.value === undefined || props.value === "" ? "" : String(props.value);
  const label = chosen ? search.labelOf(chosen) : "";
  const Dialog = ui.Dialog as NonNullable<typeof ui.Dialog>;
  const DialogContent = ui.DialogContent as NonNullable<typeof ui.DialogContent>;
  const DialogHeader = ui.DialogHeader as NonNullable<typeof ui.DialogHeader>;
  const DialogTitle = ui.DialogTitle as NonNullable<typeof ui.DialogTitle>;

  const show = (next: boolean) => {
    setOpen(next);
    if (!next) {
      search.setTerm("");
      props.onBlur();
    }
  };
  const pick = (option: Option) => {
    search.remember(option);
    props.onChange(fromOption(field, option.value));
    show(false);
  };

  return (
    <div className="flex items-center gap-1" data-ftg-widget="record-picker">
      <div id={props.id} tabIndex={-1} aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy} className="min-w-0 flex-1 rounded-md outline-none aria-[invalid]:ring-1 aria-[invalid]:ring-destructive">
        <ui.Button type="button" variant="outline" className="w-full justify-between font-normal" disabled={props.disabled} onClick={() => show(true)}>
          <span className={`truncate ${label ? "" : "text-muted-foreground"}`}>{label || (view.placeholder ? t(view.placeholder) : t("ftg.picker.choose"))}</span>
          <span aria-hidden="true" className="text-muted-foreground">
            …
          </span>
        </ui.Button>
      </div>
      {chosen && !props.disabled ? (
        <button
          type="button"
          className={`${partButton} size-8 shrink-0 text-muted-foreground hover:bg-muted`}
          aria-label={t("ftg.lookup.clear")}
          onClick={() => {
            props.onChange("");
            props.onBlur();
          }}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
      <Dialog open={open} onOpenChange={show}>
        <DialogContent className="flex max-h-[80vh] flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t(view.label)}</DialogTitle>
          </DialogHeader>
          <ui.Input type="search" value={search.term} placeholder={t("ftg.picker.search")} aria-label={t("ftg.picker.search")} autoComplete="off" onChange={(event) => search.setTerm(event.target.value)} />
          <div role="listbox" aria-label={t(view.label)} className="flex min-h-24 flex-col overflow-auto rounded-md border p-1 text-sm" data-ftg-options>
            {search.results.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={option.value === chosen}
                data-ftg-option={option.value}
                className="flex flex-col rounded-sm px-2 py-1.5 text-start outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent aria-selected:font-medium"
                onClick={() => pick(option)}
              >
                <span>{option.label}</span>
                {option.description ? <span className="text-xs text-muted-foreground">{option.description}</span> : null}
              </button>
            ))}
            {search.results.length === 0 ? (
              <p className="px-2 py-1.5 text-muted-foreground" role="status">
                {search.searching || props.optionsLoading ? t("ftg.lookup.searching") : t("ftg.lookup.none")}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
