import { useEffect, useRef, useState } from "react";
import type { FilterView } from "../core/table-types";
import { useFtg } from "../form/context";
import type { Option } from "../widgets/types";
import type { TableRuntime } from "./types";

const ALL = "__all";

/** A text box that reports its value after typing pauses, so each keystroke is not a request. */
export function DebouncedInput({
  runtime,
  value,
  onChange,
  label,
  type,
  className,
}: {
  runtime: TableRuntime;
  value: string;
  onChange: (value: string) => void;
  label: string;
  type?: string;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const latest = useRef(onChange);
  latest.current = onChange;
  /** Values this box reported that have not come back yet, oldest first. */
  const pending = useRef<string[]>([]);
  /** What the box last reported, or last took over from outside. */
  const settled = useRef(value);
  useEffect(() => {
    // A value this box reported comes back a moment later (the URL is written in between). By then
    // more may have been typed: its own echo must never replace what is in the box.
    const echo = pending.current.indexOf(value);
    if (echo >= 0) {
      pending.current = pending.current.slice(echo + 1);
      return;
    }
    if (value === settled.current) return;
    // A change from somewhere else ("Clear filters", a link, the back button) does replace it.
    pending.current = [];
    settled.current = value;
    setText(value);
  }, [value]);
  useEffect(() => {
    if (text === settled.current) return;
    const timer = setTimeout(() => {
      settled.current = text;
      pending.current.push(text);
      latest.current(text);
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  const Input = runtime.ui.Input;
  return <Input type={type ?? "text"} className={className ?? "h-8 w-44"} value={text} placeholder={label} aria-label={label} onChange={(event) => setText(event.target.value)} />;
}

/** The choices of a filter whose data source loads them (records of another entity). */
function useFilterOptions(filter: FilterView, values: Record<string, string>): { options: Option[]; loading: boolean } {
  const { dataSources } = useFtg();
  // Read through a ref: a provider re-rendering with a new object must not reload the choices.
  const sources = useRef(dataSources);
  sources.current = dataSources;
  const latest = useRef(values);
  latest.current = values;
  const [loaded, setLoaded] = useState<{ options: Option[]; loading: boolean }>({ options: [], loading: Boolean(filter.dataSource) });
  useEffect(() => {
    if (!filter.dataSource) return;
    const source = sources.current[filter.dataSource];
    if (!source) {
      console.error(`ftg: data source "${filter.dataSource}" (filter "${filter.name}") is not registered. Pass it to <FtgProvider dataSources={{ "${filter.dataSource}": loader }}>.`);
      setLoaded({ options: [], loading: false });
      return;
    }
    let cancelled = false;
    Promise.resolve(source({ field: filter.name, values: latest.current }))
      .then((options) => !cancelled && setLoaded({ options, loading: false }))
      .catch(() => !cancelled && setLoaded({ options: [], loading: false }));
    return () => {
      cancelled = true;
    };
  }, [filter.dataSource, filter.name]);
  return loaded;
}

/** The control of one API filter: a dropdown for choices and yes/no, a text or date box otherwise. */
export function FilterControl({ runtime, filter, className }: { runtime: TableRuntime; filter: FilterView; className?: string }) {
  const { ui, t, state, setState } = runtime;
  const label = t(filter.label);
  const value = state.filters[filter.name] ?? "";
  const set = (next: string) => setState({ filters: { [filter.name]: next } });
  const loaded = useFilterOptions(filter, state.filters);
  if (filter.control === "select" || filter.control === "boolean") {
    const choices =
      filter.control === "boolean"
        ? [
            { value: "true", label: t("ftg.table.yes") },
            { value: "false", label: t("ftg.table.no") },
          ]
        : filter.dataSource
          ? // A value that came with the address is offered before its name has loaded, so it stays chosen.
            [...loaded.options, ...(value !== "" && !loaded.options.some((option) => option.value === value) ? [{ value, label: loaded.loading ? "…" : value }] : [])]
          : (filter.choices ?? []).map((choice) => ({ value: choice.value, label: t(choice.label) }));
    return (
      // An empty value cannot be a dropdown item in most kits, so "all" has a name of its own.
      <ui.Select value={value === "" ? ALL : value} onValueChange={(next) => set(next === ALL ? "" : next)}>
        <ui.SelectTrigger className={className ?? "h-8 w-auto min-w-36"} aria-label={label}>
          <ui.SelectValue placeholder={label} />
        </ui.SelectTrigger>
        <ui.SelectContent>
          <ui.SelectItem value={ALL}>{`${label}: ${t("ftg.table.all")}`}</ui.SelectItem>
          {choices.map((choice) => (
            <ui.SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </ui.SelectItem>
          ))}
        </ui.SelectContent>
      </ui.Select>
    );
  }
  return <DebouncedInput runtime={runtime} value={value} onChange={set} label={label} type={filter.control === "date" ? "date" : "text"} className={className} />;
}

/** Whether anything narrows the list right now. */
export function isFiltered(runtime: TableRuntime): boolean {
  const { state } = runtime;
  return state.search !== "" || Object.values(state.filters).some((value) => value !== "") || Object.values(state.columns).some((value) => value !== "");
}
