import { useEffect, useRef, useState } from "react";
import type { Option, WidgetProps } from "./types";

/** How long typing must pause before the API is asked. */
const PAUSE_MS = 250;

export type Search = {
  term: string;
  setTerm: (term: string) => void;
  /** What matches the term: the field's first choices while nothing is typed. */
  results: Option[];
  searching: boolean;
  /** The text to show for a value: from what was loaded, what was picked, or the record being edited. */
  labelOf: (value: string) => string;
  /** Keeps the label of a choice the user picked, so it can be shown after the list has moved on. */
  remember: (option: Option) => void;
};

/**
 * Searching the choices of a field as the user types. The field's data source is asked with
 * the typed text (`search`); a data source that cannot search answers with its plain list, which
 * is then narrowed here. Fixed choices are narrowed here too.
 */
export function useSearch(props: WidgetProps): Search {
  const { view, field } = props;
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ term: string; options: Option[] } | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  const picked = useRef(new Map<string, string>());
  const loader = view.dataSource ? props.registry?.dataSources?.[view.dataSource] : undefined;
  // Read through refs: a new object from the provider or the form must not start a search.
  const load = useRef(loader);
  load.current = loader;
  const values = useRef(props.form?.values);
  values.current = props.form?.values;
  const wanted = term.trim();

  useEffect(() => {
    if (wanted === "" || !load.current) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      Promise.resolve(load.current?.({ field: props.name, values: values.current?.() ?? {}, search: wanted }) ?? [])
        .then((options) => {
          if (cancelled) return;
          setFound({ term: wanted, options });
          setSearching(false);
        })
        .catch(() => {
          if (cancelled) return;
          setFound({ term: wanted, options: [] });
          setSearching(false);
        });
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wanted, props.name]);

  const narrow = (options: Option[]) => {
    const needle = wanted.toLowerCase();
    return options.filter((option) => option.label.toLowerCase().includes(needle) || (option.description ?? "").toLowerCase().includes(needle));
  };
  let results = props.options;
  if (wanted !== "") {
    if (!loader) results = narrow(props.options);
    else if (found?.term === wanted) {
      // The same list as without a search: this data source does not search, so the narrowing is done here.
      const same = found.options.length === props.options.length && found.options.every((option, index) => option.value === props.options[index]?.value);
      results = same ? narrow(found.options) : found.options;
    } else results = found ? found.options : [];
  }

  const labelOf = (value: string): string => {
    const known = props.options.find((option) => option.value === value) ?? found?.options.find((option) => option.value === value);
    if (known) return known.label;
    const kept = picked.current.get(value);
    if (kept !== undefined) return kept;
    // An edit form knows the name behind the ID: the record holds the reference it came from.
    const relation = field.relation;
    const reference = relation ? props.form?.record?.[relation.readField] : undefined;
    if (relation && reference !== null && typeof reference === "object" && !Array.isArray(reference)) {
      const entry = reference as Record<string, unknown>;
      if (String(entry[relation.idKey]) === value) return String(entry[relation.labelKey ?? "name"] ?? value);
    }
    return value;
  };

  return { term, setTerm, results, searching: searching || (wanted !== "" && Boolean(loader) && found?.term !== wanted), labelOf, remember: (option) => picked.current.set(option.value, option.label) };
}
