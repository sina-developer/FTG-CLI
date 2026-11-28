import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "file",
  since: "0.12.0",
  description: "A file, chosen or dropped. A `binary` field keeps the file and sends it with the form as form data; any other field keeps what the uploader named in `options.upload` gave back for it (a URL, an ID). `options.accept` limits the kinds, `options.maxSize` the size in bytes.",
  ui: ["Button"],
  match: (field) => (field.format === "binary" || (field.type === "array" && field.items?.format === "binary") || (field.file && (field.type === "string" || field.type === "integer")) ? 40 : 0),
  // What the spec says a file may be (`x-file`) becomes the widget's limits. A field that is not a
  // file in the API keeps a file's ID or address: it is sent first, through the uploader named here.
  options: (_name, field) => {
    const binary = (field.type === "array" ? field.items?.format : field.format) === "binary";
    const rules = field.file ?? (field.type === "array" ? field.items?.file : undefined);
    const out: Record<string, unknown> = { ...(rules?.accept ? { accept: rules.accept.join(",") } : {}), ...(rules?.maxBytes ? { maxSize: rules.maxBytes } : {}), ...(binary ? {} : { upload: "files" }) };
    return Object.keys(out).length > 0 ? out : undefined;
  },
  empty: null,
  sketch: "[ Choose file ] or drop",
  types: ["string", "integer", "array"],
};
