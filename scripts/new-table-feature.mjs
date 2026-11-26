#!/usr/bin/env node
// Scaffolds a new built-in table feature: npm run table-feature:new -- <name> [slot]
// Slots: toolbar-start, toolbar-end (default), above, header-row, footer, behavior.
// Creates src/table-features/<name>/{meta.ts,feature.tsx}, registers both halves and adds the manifest entry.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [name, slot = "toolbar-end"] = process.argv.slice(2);
const slots = ["toolbar-start", "toolbar-end", "above", "header-row", "footer", "behavior"];

if (!name || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || !slots.includes(slot)) {
  console.error(`Usage: npm run table-feature:new -- <name> [slot]\n  name: lowercase kebab-case, for example saved-views\n  slot: ${slots.join(", ")} (default: toolbar-end)`);
  process.exit(2);
}

const folder = path.join(root, "src", "table-features");
const dir = path.join(folder, name);
const manifestPath = path.join(folder, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (existsSync(dir) || manifest[name]) {
  console.error(`A table feature named "${name}" already exists. Released names are permanent; pick a new name.`);
  process.exit(2);
}

const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const [major, minor] = version.split(".").map(Number);
// A new feature ships in the next minor release.
const since = `${major}.${minor + 1}.0`;
const camel = name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const pascal = camel.charAt(0).toUpperCase() + camel.slice(1);
const group = slot === "footer" ? "Footer" : slot === "header-row" ? "Columns" : slot === "behavior" || slot === "above" ? "Rows" : "Toolbar";

mkdirSync(dir, { recursive: true });
writeFileSync(
  path.join(dir, "meta.ts"),
  `import type { TableFeatureMeta } from "../types";

export const meta: TableFeatureMeta = {
  name: "${name}",
  since: "${since}",
  // Short label for the CLI's feature picker.
  title: "TODO",
  description: "TODO: one sentence on what it gives the user.",
  slot: "${slot}",
  group: "${group}",
  // Whether it is ticked by default when a table is generated.
  default: false,
  // Return a reason string when the endpoint cannot support it; the CLI then leaves it out.
  // available: (query) => (query.search ? true : "the endpoint has no search parameter"),
  // Short text for the terminal sketch of the table.
  sketch: "[ ${name} ]",
};
`,
);
if (slot !== "behavior") {
  writeFileSync(
    path.join(dir, "feature.tsx"),
    `import type { TableFeatureProps } from "../types";

/**
 * Draw only with \`runtime.ui\` (the injected UI kit) and Tailwind token utilities.
 * \`runtime\` has the rows, the view state and its setter, the user's layout and the actions.
 */
export function Feature({ runtime${slot === "header-row" ? ", column" : ""} }: TableFeatureProps) {
  const { ui, t } = runtime;
  ${slot === "header-row" ? "if (!column) return null;\n  " : ""}return (
    <ui.Button type="button" variant="outline" size="sm" onClick={() => runtime.refetch()}>
      {t({ key: "ftg.table.${camel}", default: "${name}" })}
    </ui.Button>
  );
}
`,
  );
}

/** Adds an import after the last matching import and an entry before the closing line of the list. */
function register(file, importPattern, importLine, entryLine, listEnd) {
  const filePath = path.join(folder, file);
  const lines = readFileSync(filePath, "utf8").split("\n");
  const lastImport = lines.findLastIndex((line) => importPattern.test(line));
  lines.splice(lastImport + 1, 0, importLine);
  const end = lines.findIndex((line, index) => index > lastImport && line === listEnd);
  lines.splice(end, 0, entryLine);
  writeFileSync(filePath, lines.join("\n"));
}

register("metas.ts", /^import \{ meta as /, `import { meta as ${camel}Meta } from "./${name}/meta";`, `  ${camel}Meta,`, "];");
if (slot !== "behavior") {
  register(
    "components.ts",
    /^import \{ Feature as /,
    `import { Feature as ${pascal}Feature } from "./${name}/feature";`,
    `  ${name.includes("-") ? JSON.stringify(name) : name}: ${pascal}Feature,`,
    "};",
  );
}

manifest[name] = since;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Created src/table-features/${name}/ (slot ${slot}, since ${since}).
Next:
  1. Fill in meta.ts${slot === "behavior" ? ", then read the flag in src/table/FtgTable.tsx with has(\"" + name + "\")" : " and feature.tsx"}.
  2. Add its text to src/form/messages.ts (en and fa) if it shows any.
  3. Add a case to tests/table.test.tsx.
  4. npm test, then bump the version to ${since} and add a CHANGELOG entry.
See docs/adding-a-table-feature.md.`);
