import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { FTG_VERSION, PACKAGE_NAME } from "../../core/version";
import { testDependencies } from "../gen/tests";
import { hashText } from "../openapi/load";
import { configExists, CONFIG_FILE, findProjectRoot, loadConfig } from "../project/config";
import { dependencyAvailable, findGlobalCss, hasDependency, readPackageJson } from "../project/detect";
import { findFiles } from "../project/layout";
import { assertBaseUiAdaptable, inspectShadcn, shadcnCommand } from "../project/shadcn";
import { previewAvailability, tailwindFor } from "../preview/server";
import { CliError, EXIT, type CommandResult } from "../util/output";
import { isUrl, relativePosix } from "../util/paths";
import { hasViteConfig, type SourceFile } from "./generate";
import { nextCacheComponents } from "./init";
import { runValidate } from "./validate";

export type Check = {
  id: string;
  /** `fail`: something generated does not work as it is. `warn`: it works, with a catch. */
  status: "ok" | "warn" | "fail";
  message: string;
  fix?: string;
};

/** Whether any source file of the app mentions a text: how an import of a generated file is looked for. */
function mentioned(projectRoot: string, text: string, skip: string): boolean {
  const visit = (dir: string, depth: number): boolean => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return false;
    }
    for (const name of names) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const entry = path.join(dir, name);
      let directory = false;
      try {
        directory = statSync(entry).isDirectory();
      } catch {
        continue;
      }
      if (directory) {
        if (depth < 8 && visit(entry, depth + 1)) return true;
      } else if (/\.(tsx?|jsx?|mts|mjs)$/.test(name) && entry !== skip && !name.endsWith(".gen.ts")) {
        try {
          if (readFileSync(entry, "utf8").includes(text)) return true;
        } catch {
          // unreadable: not a match
        }
      }
    }
    return false;
  };
  return ["src", "app", "pages", "lib"].some((folder) => visit(path.join(projectRoot, folder), 0));
}

/**
 * Looks the project over the way a person would after "it does not work": is everything ftg
 * needs installed and wired, is anything generated out of date, does it validate. Nothing is
 * written. Every problem names its fix.
 */
export async function runDoctor(options: { cwd: string }): Promise<CommandResult> {
  const projectRoot = findProjectRoot(options.cwd);
  const pkg = readPackageJson(projectRoot);
  const checks: Check[] = [];
  const add = (id: string, status: Check["status"], message: string, fix?: string) => checks.push({ id, status, message, ...(fix ? { fix } : {}) });
  const done = (): CommandResult => {
    const failed = checks.filter((check) => check.status === "fail").length;
    const warned = checks.filter((check) => check.status === "warn").length;
    return { ok: failed === 0, command: "doctor", projectRoot, version: FTG_VERSION, checks, summary: { ok: checks.length - failed - warned, warn: warned, fail: failed }, ...(failed > 0 ? { exitCode: EXIT.validation } : {}) };
  };

  // ---- the config: nothing else can be checked without it
  if (!configExists(projectRoot)) {
    add("config", "fail", `${CONFIG_FILE} is missing: ftg is not set up in ${projectRoot}.`, "Run `ftg init`.");
    return done();
  }
  let loaded;
  try {
    loaded = await loadConfig(projectRoot);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    add("config", "fail", error.problem.message, error.problem.fix);
    return done();
  }
  const { config } = loaded;
  add("config", "ok", `${CONFIG_FILE} loads.`);
  const rel = (absolute: string) => relativePosix(projectRoot, absolute);
  const scan = (suffixes: string[]) => [...new Set(loaded.layout.scanRoots.flatMap((scanRoot) => findFiles(scanRoot, suffixes)))];
  const forms = scan([".form.ts"]);
  const tables = scan([".table.ts"]);

  // ---- packages
  if (hasDependency(pkg, PACKAGE_NAME)) add("package", "ok", `${PACKAGE_NAME} is a dependency of the project.`);
  else add("package", "fail", `${PACKAGE_NAME} is not in the project's dependencies, so the generated files cannot import it.`, `Add it: npm i github:sina-developer/FTG-CLI (or the tarball you build from a clone).`);
  const peers = [...(forms.length > 0 || tables.length === 0 ? ["react-hook-form"] : []), ...(tables.length > 0 ? ["react-hook-form", "@tanstack/react-table", "@tanstack/react-query", "nuqs"] : [])];
  const missingPeers = [...new Set(peers)].filter((name) => !dependencyAvailable(projectRoot, name));
  if (missingPeers.length > 0) add("peers", "fail", `Packages the engines need are not installed: ${missingPeers.join(", ")}.`, `npm i ${missingPeers.join(" ")}`);
  else add("peers", "ok", "The packages the engines need are installed.");

  // ---- the UI kit
  const scope = { tables: tables.length > 0 };
  const shadcn = inspectShadcn(projectRoot, scope);
  const uiFile = path.join(loaded.root, "ftg.ui.ts");
  if (!existsSync(uiFile)) add("ui-file", "fail", `${rel(uiFile)} is missing: forms and tables have nothing to draw with.`, "Run `ftg init` to write it again.");
  else if (tables.length > 0 && !/\bTableRow\b/.test(readFileSync(uiFile, "utf8"))) add("ui-file", "fail", `${rel(uiFile)} lacks the components tables draw with, so tables throw when they are drawn.`, "Run `ftg generate table` again (it adds them), or `ftg init --tables`.");
  else add("ui-file", "ok", `${rel(uiFile)} is in place.`);
  if (config.ui.kit === "shadcn") {
    if (!shadcn.installed) add("ui-kit", "fail", "shadcn/ui is not set up (no components.json).", `Run \`${shadcnCommand(["init"])}\`.`);
    else if (shadcn.missing.length > 0) add("ui-kit", "fail", `shadcn/ui components are missing: ${shadcn.missing.join(", ")}.`, `Run \`${shadcnCommand(["add", ...shadcn.missing])}\`.`);
    else {
      try {
        assertBaseUiAdaptable(projectRoot, shadcn, scope);
        add("ui-kit", "ok", `shadcn/ui (${shadcn.base === "base" ? "Base UI" : "Radix"}) has every component needed.`);
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        add("ui-kit", "fail", error.problem.message, error.problem.fix);
      }
    }
  }

  // ---- styles
  const css = findGlobalCss(projectRoot);
  if (!css) add("styles", "warn", "No global stylesheet was found, so it cannot be checked that Tailwind sees the engines' classes.", `Make sure your global CSS has \`@import "${PACKAGE_NAME}/styles.css";\` after \`@import "tailwindcss";\`.`);
  else if (new RegExp(`${PACKAGE_NAME}/styles\\.css|node_modules/${PACKAGE_NAME}/dist`).test(readFileSync(path.join(projectRoot, css), "utf8"))) add("styles", "ok", `${css} lets Tailwind see the engines' classes.`);
  else add("styles", "fail", `${css} does not import the engines' classes, so forms and tables render unstyled.`, `Add \`@import "${PACKAGE_NAME}/styles.css";\` after \`@import "tailwindcss";\` in ${css} (or run \`ftg init\`, which adds it).`);

  // ---- what was generated, against the spec it came from
  let stale = 0;
  for (const file of scan([".source.json"])) {
    try {
      const source = JSON.parse(readFileSync(file, "utf8")) as SourceFile;
      if (isUrl(source.spec.source)) continue;
      const specFile = path.resolve(projectRoot, source.spec.source);
      if (!existsSync(specFile)) {
        add(`spec:${source.resource}`, "warn", `The spec "${source.resource}" was generated from is gone: ${source.spec.source}.`, "Put the spec back, or generate again from where it is now: `ftg generate form --from <spec> …`.");
        continue;
      }
      if (hashText(readFileSync(specFile, "utf8")) !== source.spec.hash) {
        stale += 1;
        add(`spec:${source.resource}`, "warn", `${source.spec.source} changed since "${source.resource}" was generated.`, `See what changed: \`ftg api diff ${source.resource}\`. Then generate again.`);
      }
    } catch {
      add(`spec:${path.basename(file)}`, "warn", `${rel(file)} could not be read.`, "Generate the entity again.");
    }
  }
  if (stale === 0 && forms.length + tables.length > 0) add("spec", "ok", "Everything generated matches the spec it came from.");

  // ---- wiring that only shows at run time
  const optionsIndex = path.join(loaded.root, "options.gen.ts");
  if (existsSync(optionsIndex)) {
    if (mentioned(projectRoot, "options.gen", optionsIndex)) add("options", "ok", "The generated choices (options.gen.ts) are imported by the app.");
    else add("options", "warn", `${rel(optionsIndex)} is not imported anywhere, so the dropdowns it would fill stay empty.`, "Pass it to the provider once: <FtgProvider options={options} …>.");
  }
  const accessIndex = path.join(loaded.root, "access.gen.ts");
  if (existsSync(accessIndex)) {
    if (mentioned(projectRoot, "access.gen", accessIndex)) add("access", "ok", "The access rules (access.gen.ts) are imported by the app.");
    else add("access", "fail", `${rel(accessIndex)} is not imported anywhere, so no permission rule is applied.`, "Pass it to the provider: <FtgProvider access={access} permissions={…}>.");
  }

  // ---- tests and preview
  const runner = dependencyAvailable(projectRoot, "vitest") ? "vitest" : dependencyAvailable(projectRoot, "jest") ? "jest" : undefined;
  if (!runner) add("tests", "warn", "The project has neither Vitest nor Jest, so no tests are generated.", `npm i -D ${testDependencies.vitest.join(" ")}`);
  else {
    const missing = testDependencies[runner].filter((name) => !dependencyAvailable(projectRoot, name));
    if (missing.length > 0) add("tests", "warn", `The generated tests need packages the project does not have: ${missing.join(", ")}.`, `npm i -D ${missing.join(" ")}`);
    else if (runner === "vitest" && !hasViteConfig(projectRoot)) add("tests", "warn", "Vitest has no config, so the generated tests have no browser-like environment and no import aliases.", "Generate anything again: ftg writes a minimal vitest.config.mts when there is none.");
    else add("tests", "ok", `The generated tests can run (${runner}).`);
  }
  const preview = previewAvailability(projectRoot);
  if (!preview.server) add("preview", "warn", preview.reason ?? "The live preview cannot run here.", preview.fix);
  else if (!hasViteConfig(projectRoot) && (await tailwindFor(projectRoot)).setup === "none") add("preview", "warn", "The live preview would open unstyled: it has no way to build Tailwind in this project.", "npm i -D @tailwindcss/postcss");
  else add("preview", "ok", "The live preview can run.");

  // ---- the assistant's notes
  const manifest = path.join(projectRoot, ".claude", "skills", "ftg", ".ftg-skill.json");
  if (existsSync(manifest)) {
    try {
      const installed = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version;
      if (installed === FTG_VERSION) add("skill", "ok", "The AI skill matches this version of ftg.");
      else add("skill", "warn", `The AI skill was written by ftg ${installed ?? "?"}; this is ${FTG_VERSION}.`, "Run `ftg skill` to update it.");
    } catch {
      add("skill", "warn", "The AI skill's record could not be read.", "Run `ftg skill`.");
    }
  }
  if (hasDependency(pkg, "next") && nextCacheComponents(projectRoot)) {
    add("next", "warn", "This Next.js app has cacheComponents on: a page that reads `params` for an edit form must do it under <Suspense>, and route handlers must not export `dynamic`.", `The page pattern is in the ${PACKAGE_NAME} README under "Next.js".`);
  }

  // ---- and what ftg validate says
  const validation = await runValidate({ cwd: projectRoot });
  const errors = validation.errors as { code: string; message: string }[];
  const warnings = validation.warnings as { code: string }[];
  if (errors.length > 0) add("validate", "fail", `ftg validate reports ${errors.length} error(s): ${errors.slice(0, 3).map((error) => error.message).join(" ")}${errors.length > 3 ? " …" : ""}`, "Run `ftg validate` for all of them with their fixes.");
  else if (warnings.length > 0) add("validate", "warn", `ftg validate passes with ${warnings.length} warning(s): ${[...new Set(warnings.map((warning) => warning.code))].join(", ")}.`, "Run `ftg validate` to read them.");
  else add("validate", "ok", "ftg validate passes.");

  // ---- templates
  const outdated = (validation.warnings as { code: string; file?: string }[]).filter((warning) => warning.code === "TEMPLATE_OUTDATED");
  const unused = (validation.warnings as { code: string; template?: string }[]).filter((warning) => warning.code === "TEMPLATE_UNUSED");
  const templateCount = (validation.checked as { templates?: number }).templates ?? 0;
  if (templateCount > 0) {
    if (outdated.length > 0) add("templates", "warn", `${String(outdated.length)} form(s) or table(s) are on an older version of their template: ${outdated.map((warning) => warning.file).join(", ")}.`, "Run `ftg template upgrade <name> --dry-run` to see what would change on each, then without --dry-run.");
    if (unused.length > 0) add("templates-unused", "warn", `No form or table uses: ${unused.map((warning) => warning.template).join(", ")}.`, "Put it on a screen with `ftg template apply <name> --feature <feature>`, or delete the template file.");
    if (outdated.length === 0 && unused.length === 0) add("templates", "ok", `${String(templateCount)} template(s), every one in use and every screen on the newest version.`);
  }

  return done();
}
