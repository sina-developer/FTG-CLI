import { existsSync, readFileSync } from "node:fs";
import { setProjectWidgets } from "./widgets";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import type { FtgConfig } from "../../core/types";
import { PACKAGE_NAME } from "../../core/version";
import { CliError } from "../util/output";
import { printTs } from "../util/print-ts";
import { DEFAULT_PATHS, layoutOf, projectImportAliases, setImportStyle, setProjectImports, tsAliases, type Layout } from "./layout";

export const CONFIG_FILE = "ftg.config.ts";

/** Nearest folder at or above `start` that has a package.json. */
export function findProjectRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new CliError({
        code: "NO_PROJECT",
        message: `No package.json found in ${path.resolve(start)} or any parent folder.`,
        fix: "Run ftg inside a project, or pass --cwd <project folder>.",
      });
    }
    dir = parent;
  }
}

/**
 * The file this package's core entry lives in. Schemas in a project import the package by
 * name; loading them through this path works even when the package is linked or not installed.
 */
function corePath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "index.js"), // built: dist/cli.js beside dist/index.js
    path.join(here, "../../core/index.ts"), // source: src/cli/project → src/core
    path.join(here, "../core/index.ts"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error("ftg: cannot locate its own core module.");
  return found;
}

/**
 * Imports a TypeScript module from a project (config, models, forms). With `projectRoot`, the
 * project's tsconfig import aliases (`@/…`) resolve too.
 */
export async function importProjectModule(file: string, projectRoot?: string): Promise<Record<string, unknown>> {
  // A screen that does not fit its template says so in the console while an app runs. Here the command that loads it reports the same thing, with the file.
  process.env.FTG_QUIET ??= "1";
  const aliases = projectRoot ? Object.fromEntries(tsAliases(projectRoot).map((alias) => [alias.prefix, alias.dir])) : {};
  const jiti = createJiti(file, {
    alias: { ...aliases, ...projectImportAliases(), [PACKAGE_NAME]: corePath() },
    moduleCache: false,
    fsCache: false,
    interopDefault: false,
  });
  return (await jiti.import(file)) as Record<string, unknown>;
}

export type LoadedConfig = {
  projectRoot: string;
  configPath: string;
  config: FtgConfig;
  /** Absolute path of the ftg root folder. */
  root: string;
  /** Absolute path of the message catalogs folder. */
  messagesDir: string;
  /** Where features and entities live. */
  layout: Layout;
};

export function configExists(projectRoot: string): boolean {
  return existsSync(path.join(projectRoot, CONFIG_FILE));
}

export async function loadConfig(projectRoot: string): Promise<LoadedConfig> {
  const configPath = path.join(projectRoot, CONFIG_FILE);
  if (!existsSync(configPath)) {
    throw new CliError({
      code: "NO_CONFIG",
      message: `${CONFIG_FILE} not found in ${projectRoot}.`,
      fix: "Run `ftg init` first.",
    });
  }
  let loaded: Record<string, unknown>;
  try {
    loaded = await importProjectModule(configPath);
  } catch (error) {
    throw new CliError({
      code: "CONFIG_UNREADABLE",
      message: `Could not load ${CONFIG_FILE}: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Fix the syntax error in the config file.",
      file: CONFIG_FILE,
    });
  }
  const config = (loaded.default ?? loaded.config) as FtgConfig | undefined;
  const problems: string[] = [];
  if (!config || typeof config !== "object") problems.push("it must `export default defineConfig({...})`");
  else {
    if (typeof config.root !== "string" || !config.root) problems.push("`root` must be a folder path");
    if (typeof config.messages !== "string" || !config.messages) problems.push("`messages` must be a folder path");
    if (!config.apis || typeof config.apis !== "object" || Object.keys(config.apis).length === 0) problems.push("`apis` must name at least one API");
    else if (!config.apis[config.defaultApi]) problems.push(`\`defaultApi\` ("${config.defaultApi}") must be one of the names in \`apis\``);
    if (!Array.isArray(config.locales) || !config.locales.includes(config.defaultLocale)) problems.push("`defaultLocale` must be listed in `locales`");
    if (config.importStyle !== undefined && config.importStyle !== "relative" && config.importStyle !== "alias") problems.push('`importStyle` must be "relative" or "alias"');
  }
  if (problems.length > 0 || !config) {
    throw new CliError({
      code: "CONFIG_INVALID",
      message: `${CONFIG_FILE} is not valid: ${problems.join("; ")}.`,
      fix: "Correct the config, or delete it and run `ftg init` again.",
      file: CONFIG_FILE,
    });
  }
  // From here on the CLI sees the built-in widgets as this project does.
  setProjectWidgets(config.registry?.widgets);
  // And imports files of a shared package the way the project does.
  setProjectImports(projectRoot, config.imports);
  // And writes imports between its own files the way the project does.
  setImportStyle(config.importStyle);
  // A config without path templates gets the default feature/entity layout.
  config.paths = { ...DEFAULT_PATHS, ...config.paths };
  return {
    projectRoot,
    configPath,
    config,
    layout: layoutOf(projectRoot, config.paths),
    root: path.resolve(projectRoot, config.root),
    messagesDir: path.resolve(projectRoot, config.messages),
  };
}

export function configFile(config: FtgConfig): string {
  return `import { defineConfig } from "${PACKAGE_NAME}";

// Written by \`ftg init\`. Forms go into the feature that owns them and models into their
// entity (\`paths\`). \`root\` holds only domain-neutral wiring: UI kit, API conventions, registry.
export default defineConfig(${printTs(config)});
`;
}

/** Small per-machine memory (last spec picked). Lives in node_modules so it is never committed. */
export function statePath(projectRoot: string): string {
  return path.join(projectRoot, "node_modules", ".cache", "ftg", "state.json");
}

export function readState(projectRoot: string): { lastSpec?: string } {
  try {
    return JSON.parse(readFileSync(statePath(projectRoot), "utf8")) as { lastSpec?: string };
  } catch {
    return {};
  }
}
