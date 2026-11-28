#!/usr/bin/env node
// Scaffolds a new built-in widget: npm run widget:new -- <name>
// Creates src/widgets/<name>/{meta.ts,widget.tsx}, registers both halves and adds the manifest entry.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const name = process.argv[2];

if (!name || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
  console.error("Usage: npm run widget:new -- <name>   (lowercase, kebab-case, for example national-id)");
  process.exit(2);
}

const widgets = path.join(root, "src", "widgets");
const dir = path.join(widgets, name);
const manifestPath = path.join(widgets, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (existsSync(dir) || manifest[name]) {
  console.error(`A widget named "${name}" already exists. Released names are permanent; pick a new name.`);
  process.exit(2);
}

const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const [major, minor] = version.split(".").map(Number);
// A new widget ships in the next minor release.
const since = `${major}.${minor + 1}.0`;
const camel = name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const pascal = camel.charAt(0).toUpperCase() + camel.slice(1);

mkdirSync(dir, { recursive: true });
writeFileSync(
  path.join(dir, "meta.ts"),
  `import type { WidgetMeta } from "../types";

export const meta: WidgetMeta = {
  name: "${name}",
  since: "${since}",
  description: "TODO: one sentence on what it is for.",
  // UI contract primitives the component draws with.
  ui: ["Input"],
  // 0 = never picked automatically (forms opt in with widget: "${name}").
  // Return a score to make the generator pick it: 10 by type, 20-50 by format or hint.
  match: () => 0,
  // Value of an untouched field in form state.
  empty: "",
  // One-line terminal sketch, at most 24 characters.
  sketch: "[ ${name.padEnd(20).slice(0, 20)} ]",
};
`,
);
writeFileSync(
  path.join(dir, "widget.tsx"),
  `import type { WidgetProps } from "../types";

/** Draw only with \`props.ui\` (the injected UI kit) and Tailwind token utilities. */
export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  return (
    <ui.Input
      id={props.id}
      name={props.name}
      value={typeof props.value === "string" ? props.value : ""}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.onChange(event.target.value)}
      onBlur={props.onBlur}
    />
  );
}
`,
);

/** Adds an import after the last widget import and an entry at the end of the list. */
function register(file, importLine, entryLine, listEnd) {
  const filePath = path.join(widgets, file);
  const lines = readFileSync(filePath, "utf8").split("\n");
  const lastImport = lines.findLastIndex((line) => /^import \{ (meta|Widget) as /.test(line));
  lines.splice(lastImport + 1, 0, importLine);
  const end = lines.findIndex((line, index) => index > lastImport && line === listEnd);
  lines.splice(end, 0, entryLine);
  writeFileSync(filePath, lines.join("\n"));
}

register("metas.ts", `import { meta as ${camel}Meta } from "./${name}/meta";`, `  ${camel}Meta,`, "];");
register(
  "components.ts",
  `import { Widget as ${pascal}Widget } from "./${name}/widget";`,
  `  ${name.includes("-") ? JSON.stringify(name) : name}: ${pascal}Widget,`,
  "};",
);

manifest[name] = since;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Created src/widgets/${name}/ (since ${since}).
Next:
  1. Fill in meta.ts and widget.tsx.
  2. Add a case to tests/form.test.tsx if it has its own behavior.
  3. Add it to galleryWidgets and galleryStories in src/gallery/stories.ts, and name it in skill/reference/forms.md.
  4. npm test, then bump the version to ${since} and add a CHANGELOG entry.
See docs/adding-a-widget.md.`);
