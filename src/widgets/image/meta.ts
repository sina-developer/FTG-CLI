import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "image",
  since: "0.12.0",
  description: "A picture, chosen or dropped, shown small beside its name. Holds its value the way the file widget does.",
  ui: ["Button"],
  // A file whose name says it is a picture.
  match: (field, name) => {
    const file = field.format === "binary" || (field.type === "array" && field.items?.format === "binary") || (field.file && (field.type === "string" || field.type === "integer"));
    const pictures = (field.file?.accept ?? []).length > 0 && (field.file?.accept ?? []).every((kind) => kind.startsWith("image/"));
    return file && (pictures || /(image|photo|picture|avatar|logo|cover|thumbnail)(s|Id|Url)?$/i.test(name)) ? 45 : 0;
  },
  // What the spec says a file may be (`x-file`) becomes the widget's limits. A field that is not a
  // file in the API keeps a file's ID or address: it is sent first, through the uploader named here.
  options: (_name, field) => {
    const binary = (field.type === "array" ? field.items?.format : field.format) === "binary";
    const rules = field.file ?? (field.type === "array" ? field.items?.file : undefined);
    const out: Record<string, unknown> = { ...(rules?.accept ? { accept: rules.accept.join(",") } : {}), ...(rules?.maxBytes ? { maxSize: rules.maxBytes } : {}), ...(binary ? {} : { upload: "files" }) };
    return Object.keys(out).length > 0 ? out : undefined;
  },
  empty: null,
  sketch: "[▣] [ Choose image ]",
  types: ["string", "integer", "array"],
};
