import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { CliError } from "../util/output";
import { relativePosix } from "../util/paths";
import { readJsonc } from "./detect";

export const DEFAULT_PATHS = { feature: "src/features/{feature}", entity: "src/entities/{entity}" };

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Feature and entity names become folder and file names, so they are kebab-case. */
export function checkName(kind: "feature" | "entity", name: string): string {
  if (!NAME.test(name)) {
    throw new CliError({
      code: "BAD_NAME",
      message: `"${name}" is not a valid ${kind} name.`,
      fix: "Use lowercase kebab-case, for example create-user.",
    });
  }
  return name;
}

export function isValidName(name: string): boolean {
  return NAME.test(name);
}

function fill(template: string, placeholder: string, value: string): string {
  if (!template.includes(`{${placeholder}}`)) {
    throw new CliError({
      code: "CONFIG_INVALID",
      message: `paths.${placeholder} in ftg.config.ts must contain {${placeholder}}, got "${template}".`,
      fix: `Use a template such as "${DEFAULT_PATHS[placeholder as keyof typeof DEFAULT_PATHS]}".`,
    });
  }
  return template.split(`{${placeholder}}`).join(value);
}

export type Layout = {
  featureDir: (feature: string) => string;
  entityDir: (entity: string) => string;
  /** Folders that can contain schemas, for `ftg validate`. */
  scanRoots: string[];
};

export function layoutOf(projectRoot: string, paths: { feature: string; entity: string }): Layout {
  const base = (template: string) => path.resolve(projectRoot, template.slice(0, template.indexOf("{")).replace(/[^/\\]*$/, ""));
  return {
    featureDir: (feature) => path.resolve(projectRoot, fill(paths.feature, "feature", checkName("feature", feature))),
    entityDir: (entity) => path.resolve(projectRoot, fill(paths.entity, "entity", checkName("entity", entity))),
    scanRoots: [...new Set([base(paths.feature), base(paths.entity)])],
  };
}

/** Finds files by suffix under a folder, skipping dependencies and build output. */
export function findFiles(root: string, suffixes: string[], depth = 8): string[] {
  const found: string[] = [];
  const visit = (dir: string, left: number) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const entry = path.join(dir, name);
      let isDir = false;
      try {
        isDir = statSync(entry).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (left > 0) visit(entry, left - 1);
      } else if (suffixes.some((suffix) => name.endsWith(suffix))) found.push(entry);
    }
  };
  visit(root, depth);
  return found;
}

export type Alias = { prefix: string; dir: string };

/** Import aliases from the project's tsconfig (`"@/*": ["./src/*"]`), most specific first. */
export function tsAliases(projectRoot: string): Alias[] {
  const aliases: Alias[] = [];
  for (const name of ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"]) {
    const config = readJsonc(path.join(projectRoot, name));
    const options = (config?.compilerOptions ?? {}) as { baseUrl?: string; paths?: Record<string, string[]> };
    const base = path.resolve(projectRoot, options.baseUrl ?? ".");
    for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
      const target = targets[0];
      if (!pattern.endsWith("/*") || !target?.endsWith("/*")) continue;
      const dir = path.resolve(base, target.slice(0, -2));
      if (existsSync(dir)) aliases.push({ prefix: pattern.slice(0, -2), dir });
    }
  }
  return aliases.sort((a, b) => b.dir.length - a.dir.length);
}

// Folders the project imports by a package name (`imports` in ftg.config.ts), longest first.
let mapped: { dir: string; name: string }[] = [];

/** Called when the project's config is loaded. */
export function setProjectImports(projectRoot: string, imports: Record<string, string> | undefined): void {
  mapped = Object.entries(imports ?? {})
    .map(([folder, name]) => ({ dir: path.resolve(projectRoot, folder), name }))
    .sort((a, b) => b.dir.length - a.dir.length);
}

/** How generated files import each other: by relative path (the default) or by the project's tsconfig alias. */
export type ImportStyle = "relative" | "alias";
let importStyle: ImportStyle = "relative";

/** Called when the project's config is loaded. */
export function setImportStyle(style: ImportStyle | undefined): void {
  importStyle = style ?? "relative";
}

const LOCAL_IMPORT = /(\bfrom\s+|\bimport\s+|\bimport\(\s*|\bvi\.mock\(\s*|\bjest\.mock\(\s*)(["'])(\.{1,2}\/[^"']*)\2/g;
const IMPORT_LINE = /^import\s[^;]*?from\s+["']([^"']+)["'];?$|^import\s+["']([^"']+)["'];?$/;

/**
 * A generated file as the project writes it. With `importStyle: "alias"` every relative import becomes the
 * project's alias (`@/features/x/model/x.form`), and the imports of packages come first, then a blank line, then
 * the project's own. With the default style the file is unchanged. Throws ALIAS_MISSING when a target lies
 * outside every alias of the project's tsconfig.
 */
export function localizeImports(projectRoot: string, file: string, content: string): string {
  if (importStyle !== "alias") return content;
  const aliases = tsAliases(projectRoot);
  const rewritten = content.replace(LOCAL_IMPORT, (_match, lead: string, quote: string, specifier: string) => {
    const target = path.resolve(path.dirname(file), specifier);
    const alias = aliases.find((entry) => {
      const inside = path.relative(entry.dir, target);
      return !inside.startsWith("..") && !path.isAbsolute(inside);
    });
    if (!alias) {
      throw new CliError({
        code: "ALIAS_MISSING",
        message: `importStyle is "alias", but ${path.relative(projectRoot, target).split(path.sep).join("/")} is outside every path alias of the project's tsconfig.`,
        fix: 'Add an alias to tsconfig.json (`"paths": { "@/*": ["./src/*"] }`), or remove importStyle from ftg.config.ts.',
      });
    }
    return `${lead}${quote}${alias.prefix}/${path.relative(alias.dir, target).split(path.sep).join("/")}${quote}`;
  });
  return groupImports(rewritten, aliases.map((alias) => alias.prefix));
}

/** Puts a blank line between the imports of packages and the project's own (alias) imports, in the leading block. */
function groupImports(content: string, prefixes: string[]): string {
  const lines = content.split("\n");
  const own = (specifier: string) => prefixes.some((prefix) => specifier === prefix || specifier.startsWith(`${prefix}/`));
  let previous: boolean | undefined;
  const out: string[] = [];
  for (const line of lines) {
    const match = IMPORT_LINE.exec(line);
    if (match) {
      const local = own((match[1] ?? match[2]) as string);
      if (previous === false && local && out[out.length - 1] !== "") out.push("");
      previous = local;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** The same folders as import aliases, for loading the project's files. */
export function projectImportAliases(): Record<string, string> {
  return Object.fromEntries(mapped.map((entry) => [entry.name, entry.dir]));
}

/**
 * The import specifier for `target` (a file path without extension) as written in `fromFile`.
 * Across folders it uses the project's alias (`@/entities/user/...`) when there is one, so
 * generated imports look like hand-written ones; inside a folder tree it stays relative.
 */
export function importSpecifier(projectRoot: string, fromFile: string, target: string, preferAlias: boolean): string {
  // A file of a shared package is imported by the package's name from anywhere outside that package.
  for (const entry of mapped) {
    const inside = path.relative(entry.dir, target);
    const fromInside = path.relative(entry.dir, fromFile);
    if (inside.startsWith("..") || path.isAbsolute(inside) || !(fromInside.startsWith("..") || path.isAbsolute(fromInside))) continue;
    return inside === "" ? entry.name : `${entry.name}/${inside.split(path.sep).join("/")}`;
  }
  if (preferAlias) {
    for (const alias of tsAliases(projectRoot)) {
      const inside = path.relative(alias.dir, target);
      if (!inside.startsWith("..") && !path.isAbsolute(inside)) return `${alias.prefix}/${inside.split(path.sep).join("/")}`;
    }
  }
  const relative = relativePosix(path.dirname(fromFile), target);
  return relative.startsWith(".") ? relative : `./${relative}`;
}
