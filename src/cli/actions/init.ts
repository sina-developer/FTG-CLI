import { planSkill } from "./skill";
import path from "node:path";
import type { FtgConfig } from "../../core/types";
import { PACKAGE_NAME } from "../../core/version";
import { configExists, configFile, CONFIG_FILE, findProjectRoot, loadConfig } from "../project/config";
import { detectWorkspace, findGlobalCss, hasDependency, readPackageJson } from "../project/detect";
import { findFiles } from "../project/layout";
import { assertBaseUiAdaptable, customUiFile, inspectShadcn, runShadcn, shadcnCommand, uiFile } from "../project/shadcn";
import { CliError, missingFlag, type CommandResult } from "../util/output";
import { relativePosix } from "../util/paths";
import { commit, plan, type PlannedFile } from "../write";
import { existsSync, readFileSync } from "node:fs";

export type InitOptions = {
  cwd: string;
  root?: string;
  /** Folder that holds feature folders (default: src/features). */
  features?: string;
  /** Folder that holds entity folders (default: src/entities). */
  entities?: string;
  api?: string;
  locales?: string[];
  /** Also make sure the UI kit has what tables draw with. */
  tables?: boolean;
  /** The UI kit: shadcn/ui (default), or the project's own kit, whose primitives come from `ui`. Chosen once. */
  kit?: "shadcn" | "custom";
  /** With `kit: "custom"`: the module that exports every primitive under its contract name, e.g. "@acme/ui/ftg". */
  ui?: string;
  /** Run the shadcn CLI without asking (init and missing components). */
  installShadcn?: boolean;
  dryRun?: boolean;
  /** Install the skill that teaches an AI assistant how to work with ftg here (default: true). */
  skill?: boolean;
  /** Present only in a terminal. Without them every answer must come from a flag. */
  ask?: {
    root: (suggested: string) => Promise<string>;
    /** `what` is "init" (shadcn is not set up) or "add" (components are missing). */
    shadcn: (what: "init" | "add", command: string, components: string[]) => Promise<boolean>;
  };
};

export const WHY_SHADCN =
  "ftg draws every form with your project's own components, so forms follow your theme and stay yours to restyle. " +
  "It uses shadcn/ui for that: the components are copied into your repo, not hidden in a dependency.";

function conventionsFile(): string {
  return `import { defineConventions } from "${PACKAGE_NAME}";

// How this backend talks. Change only what differs from the preset.
export default defineConventions({
  preset: "generic",
  // Where validation errors are in an error response, so forms can put them on the right fields.
  validationErrors: {
    status: [400, 422],
    errorsPath: "errors",
    fieldKey: "field",
    messageKey: "message",
    codeKey: "code",
    messagePath: "message",
  },
});
`;
}

function registryFile(): string {
  return `import type { DataSource, WidgetComponent } from "${PACKAGE_NAME}/form";

// Project extensions, referenced from schemas by name. Pass them to <FtgProvider>, and list
// the names under \`registry\` in ${CONFIG_FILE} so \`ftg validate\` can check references.

/** Custom inputs: \`widget: "my-widget"\` in a form. */
export const widgets: Record<string, WidgetComponent> = {};

/** Option loaders: \`dataSource: "country.options"\` in a form. */
export const dataSources: Record<string, DataSource> = {};
`;
}

const STYLES_IMPORT = `@import "${PACKAGE_NAME}/styles.css";`;

/**
 * The project's global stylesheet with the line that lets Tailwind see the engines' classes,
 * right after `@import "tailwindcss"`. Undefined when the line (or an older `@source` to the
 * package) is already there, or when the file does not set Tailwind 4 up this way.
 */
export function withStylesImport(css: string): string | undefined {
  if (css.includes(`${PACKAGE_NAME}/styles.css`) || new RegExp(`@source\\s+["'][^"']*node_modules/${PACKAGE_NAME}/dist`).test(css)) return undefined;
  const eol = css.includes("\r\n") ? "\r\n" : "\n";
  const lines = css.split(/\r?\n/);
  const tailwind = lines.findIndex((line) => /^\s*@import\s+["']tailwindcss["']/.test(line));
  if (tailwind < 0) return undefined;
  lines.splice(tailwind + 1, 0, `/* Lets Tailwind see the classes the ${PACKAGE_NAME} form and table engines use. */`, STYLES_IMPORT);
  return lines.join(eol);
}

/** Whether a Next.js project has `cacheComponents` on (the default of new Next.js 16 apps). */
export function nextCacheComponents(projectRoot: string): boolean {
  for (const name of ["next.config.ts", "next.config.mjs", "next.config.js", "next.config.cjs"]) {
    const file = path.join(projectRoot, name);
    if (existsSync(file)) return /\bcacheComponents\s*:\s*true\b/.test(readFileSync(file, "utf8"));
  }
  return false;
}

export async function runInit(options: InitOptions): Promise<CommandResult> {
  const projectRoot = findProjectRoot(options.cwd);
  const pkg = readPackageJson(projectRoot);

  const workspace = detectWorkspace(projectRoot);
  if (workspace && !hasDependency(pkg, "react")) {
    const apps = workspace.apps.map((app) => app.dir).join(", ") || "none found";
    throw new CliError({
      code: "WORKSPACE_ROOT",
      message: `${projectRoot} is a monorepo root (${workspace.marker}), not an app.`,
      fix: `Run ftg inside the app that will show the forms, or pass --cwd <app folder>. React apps here: ${apps}.`,
      apps: workspace.apps,
    });
  }

  // Re-running is safe: an existing config decides the root, nothing is asked again.
  let config: FtgConfig;
  const hadConfig = configExists(projectRoot);
  // A project that already has tables keeps their components, even when --tables is not passed again.
  let hasTables = false;
  if (hadConfig) {
    const loaded = await loadConfig(projectRoot);
    config = loaded.config;
    hasTables = loaded.layout.scanRoots.some((scanRoot) => findFiles(scanRoot, [".table.ts"]).length > 0);
  } else {
    const src = existsSync(path.join(projectRoot, "src")) ? "src/" : "";
    const suggested = `${src}ftg`;
    const folder = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
    const root = folder(options.root ?? (options.ask ? await options.ask.root(suggested) : suggested));
    if (path.isAbsolute(root) || root.startsWith("..")) {
      throw new CliError({
        code: "ROOT_OUTSIDE_PROJECT",
        message: `--root must be a folder inside the project, got "${root}".`,
        fix: "Use a relative path such as src/ftg.",
      });
    }
    const api = options.api ?? "core";
    const locales = options.locales?.length ? options.locales : ["en"];
    config = {
      root,
      paths: {
        feature: `${folder(options.features ?? `${src}features`)}/{feature}`,
        entity: `${folder(options.entities ?? `${src}entities`)}/{entity}`,
      },
      // Catalogs are per app, not per feature: translators work on one file per locale.
      messages: `${src}messages`,
      locales,
      defaultLocale: locales[0] as string,
      apis: { [api]: { conventions: `${root}/apis/${api}/conventions.ts` } },
      defaultApi: api,
      ui: options.kit === "custom" ? { kit: "custom", importPath: customKitModule(options.ui) } : { kit: "shadcn", importPath: "@/components/ui" },
      registry: { widgets: [], dataSources: [], transforms: [] },
    };
  }
  if (options.kit === "shadcn" && config.ui.kit === "custom") {
    throw new CliError({
      code: "KIT_CHANGE",
      message: `This project already uses its own UI kit (${config.ui.importPath}); --kit shadcn does not change that.`,
      fix: "Change `ui` in ftg.config.ts and ftg.ui.ts by hand if the project moves to shadcn/ui.",
    });
  }

  const ran: string[] = [];
  const scope = { tables: options.tables === true || hasTables };
  // A project with its own kit: no shadcn/ui. ftg.ui.ts imports every primitive from the kit's module.
  if (config.ui.kit === "custom") return finishInit(options, projectRoot, pkg, config, customUiFile(config.ui.importPath, scope), ran);

  // shadcn/ui is the default kit: it is what the forms are drawn with.
  let shadcn = inspectShadcn(projectRoot, scope);
  const ensure = async (what: "init" | "add", args: string[], components: string[]) => {
    const command = shadcnCommand(args);
    if (options.dryRun) {
      ran.push(`(dry run) ${command}`);
      return;
    }
    let approved = options.installShadcn === true;
    if (!approved) {
      if (!options.ask) {
        throw missingFlag(
          "install-shadcn",
          what === "init"
            ? `shadcn/ui is not set up in this project (no components.json). ${WHY_SHADCN}`
            : `these shadcn/ui components are missing: ${components.join(", ")}.`,
        );
      }
      approved = await options.ask.shadcn(what, command, components);
    }
    if (!approved) {
      throw new CliError({
        code: "SHADCN_REQUIRED",
        message: what === "init" ? "shadcn/ui is required and was not installed. Nothing was changed." : `Required components were not installed: ${components.join(", ")}. Nothing was changed.`,
        fix: `Run \`${command}\` yourself, then run ftg again.`,
      });
    }
    const code = await runShadcn(projectRoot, args);
    if (code !== 0) {
      throw new CliError({
        code: "SHADCN_FAILED",
        message: `\`${command}\` exited with code ${code}.`,
        fix: "Fix the error shown above, then run ftg again.",
      });
    }
    ran.push(command);
  };

  if (!shadcn.installed) {
    await ensure("init", ["init"], []);
    if (!options.dryRun) shadcn = inspectShadcn(projectRoot, scope);
  }
  if (shadcn.installed && shadcn.missing.length > 0) {
    await ensure("add", ["add", ...shadcn.missing, "--yes"], shadcn.missing);
    if (!options.dryRun) shadcn = inspectShadcn(projectRoot, scope);
  }
  if (!hadConfig) config.ui.importPath = shadcn.importPath;
  // Base UI components are adapted in ftg.ui.ts; stop here if that cannot work, before writing anything.
  if (!options.dryRun) assertBaseUiAdaptable(projectRoot, shadcn, scope);

  return finishInit(options, projectRoot, pkg, config, uiFile(config.ui.importPath, scope, shadcn.base), ran, {
    installed: shadcn.installed,
    importPath: shadcn.importPath,
    base: shadcn.base,
    missing: shadcn.missing,
  });
}

/** The module a custom kit's primitives come from: required, an import specifier the project resolves. */
function customKitModule(module: string | undefined): string {
  if (!module) throw missingFlag("ui", "--kit custom needs the module your kit's primitives are imported from, for example --ui @acme/ui/ftg.");
  if (/^\.{0,2}\//.test(module) || /\s/.test(module)) {
    throw new CliError({
      code: "INVALID_UI_MODULE",
      message: `--ui must be an import specifier such as @acme/ui/ftg or @/components/ftg-kit, got "${module}".`,
      fix: "Use the specifier the project's code imports the kit with; a relative path cannot work from ftg.ui.ts and from tests alike.",
    });
  }
  return module;
}

/** Writes the files of init, the same for every kit, and says what is left to do. */
async function finishInit(
  options: InitOptions,
  projectRoot: string,
  pkg: ReturnType<typeof readPackageJson>,
  config: FtgConfig,
  uiContent: string,
  ran: string[],
  shadcn?: { installed: boolean; importPath: string; base: string; missing: string[] },
): Promise<CommandResult> {
  const root = path.resolve(projectRoot, config.root);
  const file = (absolute: string, content: string): PlannedFile => ({
    path: absolute,
    rel: relativePosix(projectRoot, absolute),
    content,
    kind: "once",
  });
  const files: PlannedFile[] = [
    file(path.join(projectRoot, CONFIG_FILE), configFile(config)),
    file(path.join(root, "ftg.ui.ts"), uiContent),
    ...Object.entries(config.apis).map(([, api]) => file(path.resolve(projectRoot, api.conventions), conventionsFile())),
    file(path.join(root, "registry", "index.ts"), registryFile()),
    file(path.join(root, "templates", ".gitkeep"), ""),
    ...config.locales.map((locale) => file(path.resolve(projectRoot, config.messages, `${locale}.json`), "{}\n")),
  ];
  // Without this line forms and tables render unstyled, so init adds it instead of asking for it.
  const globalCss = findGlobalCss(projectRoot);
  const styled = globalCss ? withStylesImport(readFileSync(path.join(projectRoot, globalCss), "utf8")) : undefined;
  const hasStyles = Boolean(globalCss) && (styled !== undefined || readFileSync(path.join(projectRoot, globalCss as string), "utf8").includes(PACKAGE_NAME));
  if (globalCss && styled !== undefined) files.push({ path: path.join(projectRoot, globalCss), rel: globalCss, content: styled, kind: "generated" });

  const items = await plan(files);
  // The skill goes in with the rest. A skill file someone edited is left as it is: init never asks about it.
  const skill = options.skill === false ? undefined : await planSkill(projectRoot, { onConflict: "keep" });
  if (skill) items.push(...skill.items);
  if (!options.dryRun) await commit(items);

  const nextSteps: string[] = [];
  if (!hasDependency(pkg, PACKAGE_NAME)) nextSteps.push(`Add ${PACKAGE_NAME} to this project's dependencies.`);
  if (!hasDependency(pkg, "react-hook-form")) nextSteps.push("Install the form engine's peer dependency: react-hook-form.");
  if (!hasStyles) nextSteps.push(`Let Tailwind see the engine's classes: add \`${STYLES_IMPORT}\` after \`@import "tailwindcss";\` in your global CSS (Tailwind 4). ftg found no stylesheet to add it to.`);
  if (hasDependency(pkg, "next")) {
    nextSteps.push(
      nextCacheComponents(projectRoot)
        ? `Next.js with cacheComponents: a page that reads \`params\` for an edit form must do it under <Suspense>, in a Server Component that awaits them and passes the id to the form. Route handlers must not export \`dynamic\`. The page pattern is in the ${PACKAGE_NAME} README under "Next.js".`
        : `Next.js: forms and tables are Client Components; render them from a page and pass route params as props. The page patterns are in the ${PACKAGE_NAME} README under "Next.js".`,
    );
  }
  nextSteps.push(
    `Wrap the app once: <FtgProvider ui={ui} apis={{ ${config.defaultApi}: { request } }}> with \`ui\` from ${config.root}/ftg.ui.ts.`,
    `Generate a form: \`ftg create\`. Each form goes into its own feature (${config.paths.feature}), its model into the entity (${config.paths.entity}).`,
  );
  if (skill) {
    nextSteps.push(
      `AI assistants: a skill that explains ftg is in ${skill.dir}. Commit it with the project, run \`ftg skill\` after upgrading ftg, and \`ftg skill --agents\` to point other assistants at it from AGENTS.md.`,
    );
  }

  return {
    ok: true,
    command: "init",
    dryRun: options.dryRun === true,
    projectRoot,
    root: config.root,
    kit: config.ui.kit,
    ...(shadcn ? { shadcn: { ...shadcn, ran } } : {}),
    files: items.map((item) => ({ path: item.rel, action: item.action })),
    nextSteps,
  };
}
