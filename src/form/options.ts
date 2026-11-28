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
  let pending: Promise<Option[]> | undefined;
  return () => {
    if (pending) return pending;
    const api = apis()[def.api];
    if (!api) {
      console.error(`ftg: data source "${def.name}" needs the API client named "${def.api}". Pass <FtgProvider apis={{ ${def.api}: { request } }}>.`);
      return [];
    }
    const search = new URLSearchParams(Object.entries(def.query ?? {}).map(([name, value]) => [name, String(value)])).toString();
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
        options.push({ value: String(value), label: String(record[def.label] ?? value) });
      }
      return options;
    });
    pending = run;
    const done = () => {
      if (pending === run) pending = undefined;
    };
    run.then(done, done);
    return run;
  };
}
