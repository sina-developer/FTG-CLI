import { useEffect, useId, useRef, useState } from "react";
import { useSearch } from "../search";
import { fromOption, partButton } from "../shared";
import type { Option, WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const { ui, t, view, field } = props;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const search = useSearch(props);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const chosen = props.value === null || props.value === undefined || props.value === "" ? "" : String(props.value);
  const label = chosen ? search.labelOf(chosen) : "";
  const results = search.results;

  // The list closes on a click anywhere else.
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    search.setTerm("");
  };
  const pick = (option: Option) => {
    search.remember(option);
    props.onChange(fromOption(field, option.value));
    close();
    props.onBlur();
  };

  const placeholder = props.optionsLoading ? t("ftg.select.loading") : view.placeholder ? t(view.placeholder) : t("ftg.lookup.placeholder");
  return (
    <div ref={root} className="relative" data-ftg-widget="lookup">
      <div className="flex items-center gap-1">
        <ui.Input
          id={props.id}
          name={props.name}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          className="w-full"
          // While searching the box holds what is typed; otherwise the name of what is chosen.
          value={open ? search.term : label}
          placeholder={open && label ? label : placeholder}
          disabled={props.disabled}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            search.setTerm(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) setOpen(true);
              else if (results.length > 0) setActive((current) => (current + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
            } else if (event.key === "Enter" && open) {
              // Enter picks; it must not send the form while a list is open.
              event.preventDefault();
              const option = results[active];
              if (option) pick(option);
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              close();
            }
          }}
          onBlur={() => {
            close();
            props.onBlur();
          }}
        />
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
      </div>
      {open ? (
        <div id={listId} role="listbox" className="absolute start-0 top-full z-50 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md" data-ftg-options>
          {results.map((option, index) => (
            <div
              key={option.value}
              role="option"
              aria-selected={option.value === chosen}
              data-ftg-option={option.value}
              data-active={index === active || undefined}
              className="flex cursor-pointer flex-col rounded-sm px-2 py-1.5 data-[active]:bg-accent data-[active]:text-accent-foreground aria-selected:font-medium"
              // The box keeps the focus, so the click arrives before the list closes.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(option)}
            >
              <span>{option.label}</span>
              {option.description ? <span className="text-xs text-muted-foreground">{option.description}</span> : null}
            </div>
          ))}
          {results.length === 0 ? (
            <p className="px-2 py-1.5 text-muted-foreground" role="status">
              {search.searching || props.optionsLoading ? t("ftg.lookup.searching") : t("ftg.lookup.none")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
