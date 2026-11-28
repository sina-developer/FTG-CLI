import type { OptionsDef } from "../core/types";
import type { Option } from "../widgets/types";
import type { ApiClient, DataSource } from "./context";

function at(source: unknown, path: string): unknown {
  let node = source;
  for (const part of path.split(".")) node = node !== null && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
  return node;
}

/**
 * The data source of one generated options definition: it asks the list endpoint through the
 * project's API client and turns each row into a choice. Fields that ask at the same moment
 * (two dropdowns of the same form, a form and a filter) share one request.
 */
export function optionsLoader(def: OptionsDef, apis: () => Record<string, ApiClient>): DataSource {
  /** Requests on their way, by what was searched for ("" for the plain list). */
  const pending = new Map<string, Promise<Option[]>>();
  return (context) => {
    // A search the endpoint cannot do is answered with the plain list; the widget narrows it itself.
    const term = def.search && context?.search ? context.search.trim() : "";
    const waiting = pending.get(term);
    if (waiting) return waiting;
    const api = apis()[def.api];
    if (!api) {
      console.error(`ftg: data source "${def.name}" needs the API client named "${def.api}". Pass <FtgProvider apis={{ ${def.api}: { request } }}>.`);
      return [];
    }
    const search = new URLSearchParams([...Object.entries(def.query ?? {}).map(([name, value]) => [name, String(value)]), ...(term && def.search ? [[def.search.param, term]] : [])]).toString();
    const run = api.request({ method: "GET", path: search ? `${def.path}?${search}` : def.path }).then((response) => {
      if (response.status < 200 || response.status >= 300) {
        console.error(`ftg: data source "${def.name}": GET ${def.path} answered ${response.status}, so its fields have no choices.`);
        return [];
      }
      const rows = def.itemsPath === "" ? response.data : at(response.data, def.itemsPath);
      const options: Option[] = [];
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row === null || typeof row !== "object") continue;
        const record = row as Record<string, unknown>;
        const value = record[def.value];
        if (value === null || value === undefined) continue;
        const description = def.description ? record[def.description] : undefined;
        options.push({ value: String(value), label: String(record[def.label] ?? value), ...(description === null || description === undefined || description === "" ? {} : { description: String(description) }) });
      }
      return options;
    });
    pending.set(term, run);
    const done = () => {
      if (pending.get(term) === run) pending.delete(term);
    };
    run.then(done, done);
    return run;
  };
}
