import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { relativePosix } from "../util/paths";

type PackageJson = {
  name?: string;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

export function readPackageJson(dir: string): PackageJson | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as PackageJson;
  } catch {
    return undefined;
  }
}

/** Reads JSON that may contain comments and trailing commas (tsconfig, components.json). */
export function readJsonc(file: string): Record<string, unknown> | undefined {
  try {
    const text = readFileSync(file, "utf8")
      // Comments, but not `//` inside strings such as URLs.
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, text: string | undefined) => text ?? "")
      .replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

export function hasDependency(pkg: PackageJson | undefined, name: string): boolean {
  return Boolean(pkg?.dependencies?.[name] ?? pkg?.devDependencies?.[name] ?? pkg?.peerDependencies?.[name]);
}

/**
 * Whether a package is declared by the project or by a parent folder's package.json.
 * In a monorepo the test runner and its libraries usually sit at the workspace root.
 */
export function dependencyAvailable(projectRoot: string, name: string): boolean {
  let dir = path.resolve(projectRoot);
  for (let depth = 0; depth < 5; depth += 1) {
    if (hasDependency(readPackageJson(dir), name)) return true;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

export type Workspace = {
  /** How the monorepo was recognized. */
  marker: string;
  /** Workspace packages that depend on React: the places a form can live. Relative to the root. */
  apps: { dir: string; name: string }[];
};

/** Recognizes a monorepo root by pnpm-workspace.yaml, package.json workspaces, turbo.json or nx.json. */
export function detectWorkspace(dir: string): Workspace | undefined {
  const pkg = readPackageJson(dir);
  let patterns: string[] | undefined;
  let marker = "";

  if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
    marker = "pnpm-workspace.yaml";
    try {
      const doc = parseYaml(readFileSync(path.join(dir, "pnpm-workspace.yaml"), "utf8")) as { packages?: string[] } | null;
      patterns = doc?.packages;
    } catch {
      patterns = undefined;
    }
  } else if (pkg?.workspaces) {
    marker = "package.json workspaces";
    patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces.packages;
  } else if (existsSync(path.join(dir, "turbo.json"))) marker = "turbo.json";
  else if (existsSync(path.join(dir, "nx.json"))) marker = "nx.json";
  else return undefined;

  const apps: Workspace["apps"] = [];
  for (const pattern of patterns ?? ["apps/*", "packages/*"]) {
    if (pattern.startsWith("!")) continue;
    // One trailing wildcard level covers the layouts used in practice (apps/*, packages/*).
    const base = pattern.replace(/\/\*\*?$/, "");
    const folders = pattern === base ? [path.join(dir, base)] : listDirs(path.join(dir, base));
    for (const folder of folders) {
      const child = readPackageJson(folder);
      if (child && hasDependency(child, "react")) {
        apps.push({ dir: relativePosix(dir, folder), name: child.name ?? path.basename(folder) });
      }
    }
  }
  return { marker, apps };
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .map((name) => path.join(dir, name))
      .filter((entry) => statSync(entry).isDirectory());
  } catch {
    return [];
  }
}

const SPEC_FOLDERS = ["openapi", "specs", "spec", "api", "docs", "."];
const SPEC_EXTENSIONS = [".json", ".yaml", ".yml"];

/** Finds OpenAPI files in the usual folders. Paths are relative to the project root. */
export function findSpecs(projectRoot: string): string[] {
  const found = new Set<string>();
  const visit = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const entry = path.join(dir, name);
      let stats;
      try {
        stats = statSync(entry);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (depth > 0) visit(entry, depth - 1);
      } else if (SPEC_EXTENSIONS.includes(path.extname(name).toLowerCase()) && stats.size < 20_000_000 && looksLikeOpenApi(entry)) {
        found.add(relativePosix(projectRoot, entry));
      }
    }
  };
  for (const folder of SPEC_FOLDERS) visit(path.join(projectRoot, folder), folder === "." ? 0 : 2);
  return [...found].sort();
}

function looksLikeOpenApi(file: string): boolean {
  try {
    // The version key is near the top of every spec; reading the start avoids parsing large files.
    return /["']?openapi["']?\s*:\s*["']?3\./.test(readFileSync(file, "utf8").slice(0, 4000));
  } catch {
    return false;
  }
}

/** The stylesheet that sets up Tailwind and the theme: shadcn records it, otherwise the usual places. */
export function findGlobalCss(projectRoot: string): string | undefined {
  const recorded = (readJsonc(path.join(projectRoot, "components.json"))?.tailwind as { css?: string } | undefined)?.css;
  const candidates = [recorded, "src/app/globals.css", "app/globals.css", "src/index.css", "src/styles/globals.css", "src/globals.css", "src/styles.css", "styles/globals.css", "src/app.css"];
  return candidates.find((candidate): candidate is string => Boolean(candidate) && existsSync(path.join(projectRoot, candidate as string)));
}
