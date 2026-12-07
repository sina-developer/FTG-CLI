import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { FTG_VERSION, PACKAGE_NAME, SCHEMA_FORMAT } from "../../core/version";
import { apiFile, apiGenFile, buildFormView, entityIndexFile, featureIndexFile, formFile, formUiFile, modelExport, modelFile, modelGenFile, type FormView } from "../gen/form";
import { defaultLayout, findPreset, layoutPresets } from "../gen/layouts";
import { buildTableView, defaultFeatures, editFor, queryFile, queryGenFile, tableFile, tableIndexFile, tableUiFile, type TableView } from "../gen/table";
import { buildTableTest } from "../gen/table-tests";
import { optionsGenFile, optionsIndexFile, planOptions, readOptionsFile, registerBlock } from "../gen/options";
import { buildFormTest, testDependencies, type TestRunner } from "../gen/tests";
import { buildResource, listOperations, type Diagnostic, type ResourceIR } from "../openapi/ir";
import { buildList, type ListIR } from "../openapi/list";
import { hashText, loadSpec, type LoadedSpec } from "../openapi/load";
import { findProjectRoot, loadConfig, statePath, type LoadedConfig } from "../project/config";
import { dependencyAvailable } from "../project/detect";
import { checkName, findFiles, importSpecifier, localizeImports, tsAliases } from "../project/layout";
import { assertBaseUiAdaptable, inspectShadcn, planCustomTableUi, planTableUi, runShadcn, shadcnCommand } from "../project/shadcn";
import { CliError, EXIT, missingFlag, type CommandResult } from "../util/output";
import { isUrl, kebab, relativePosix } from "../util/paths";
import { commit, plan, writesOwnPath, type ConflictPolicy, type PlanItem, type PlannedFile } from "../write";
import { runValidate } from "./validate";

/**
 * Provenance of one entity: where its model came from and what ftg wrote for it, including the
 * forms in other folders. Stored beside the model as `<entity>.source.json`.
 */
export type SourceFile = {
  format: number;
  generator: string;
  resource: string;
  api: string;
  spec: { source: string; version: string; hash: string };
  /** `form` is the form file, relative to the project root. */
  operations: Record<string, { kind: string; method: string; path: string; feature: string; form: string; layout: string; /** The table file of a list operation. */ table?: string; /** The table features chosen for it. */ features?: string[] }>;
  /** Write fields with no source in the read shape, per operation. */
  unpaired: Record<string, string[]>;
  /**
   * Hash of each file as ftg last wrote it, by path relative to the project root.
   * A different hash on disk means the file was edited by hand.
   */
  files: Record<string, string>;
};

export type GenerateOptions = {
  cwd: string;
  from: string;
  operations: string[];
  api?: string;
  /** Layout preset per operationId; `*` applies to all. */
  layouts?: Record<string, string>;
  /** Feature folder per operationId. Default: the operationId in kebab-case (`createUser` → `create-user`). */
  features?: Record<string, string>;
  /** operationIds of GET list endpoints to generate tables for. */
  tables?: string[];
  /** Table features per list operationId; `*` applies to all. Default: what the endpoint supports. */
  tableFeatures?: Record<string, string[]>;
  onConflict?: ConflictPolicy;
  /** Write a test file per form. Default: true, when the project has Vitest or Jest. */
  tests?: boolean;
  /** Run the shadcn CLI without asking when tables need components the project does not have. */
  installShadcn?: boolean;
  dryRun?: boolean;
  /** Present only in a terminal: decides one hand-edited file. */
  resolveConflict?: (item: PlanItem) => Promise<ConflictPolicy>;
};

export type GeneratedForm = {
  entity: string;
  feature: string;
  operation: string;
  id: string;
  file: string;
  component: string;
  /** The generated test file, when one was written. */
  test?: string;
  layout: string;
  exportName: string;
};

export type GeneratedTable = {
  entity: string;
  feature: string;
  operation: string;
  id: string;
  file: string;
  component: string;
  /** The generated test file, when one was written. */
  test?: string;
  features: string[];
  exportName: string;
};

export type PreparedResource = {
  ir: ResourceIR;
  /** Entity folder name (kebab-case). */
  entity: string;
  /** Absolute folder of the entity. */
  dir: string;
  previous?: SourceFile;
  requested: string[];
  views: Record<string, FormView>;
  layouts: Record<string, string>;
  features: Record<string, string>;
  /** Tables to generate for this entity. */
  tables: { id: string; ir: ListIR; view: TableView }[];
};

export type Prepared = {
  loaded: LoadedConfig;
  spec: LoadedSpec;
  specSource: string;
  api: string;
  resources: PreparedResource[];
  warnings: Diagnostic[];
};

async function readSource(file: string): Promise<SourceFile | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as SourceFile;
  } catch {
    return undefined;
  }
}

export const defaultFeature = (operationId: string) => kebab(operationId);

/** The feature an operation was generated into before, if any. For the wizard's defaults. */
export async function previousFeatures(cwd: string, tags: string[]): Promise<Record<string, string>> {
  const loaded = await loadConfig(findProjectRoot(cwd));
  const out: Record<string, string> = {};
  for (const tag of tags) {
    const entity = kebab(tag);
    const source = await readSource(path.join(loaded.layout.entityDir(entity), "model", `${entity}.source.json`));
    for (const [id, operation] of Object.entries(source?.operations ?? {})) if (operation.feature) out[id] = operation.feature;
  }
  return out;
}

/** The table features an operation was generated with before, if any. For the wizard's defaults. */
export async function previousTableFeatures(cwd: string, tags: string[]): Promise<Record<string, string[]>> {
  const loaded = await loadConfig(findProjectRoot(cwd));
  const out: Record<string, string[]> = {};
  for (const tag of tags) {
    const entity = kebab(tag);
    const source = await readSource(path.join(loaded.layout.entityDir(entity), "model", `${entity}.source.json`));
    for (const [id, operation] of Object.entries(source?.operations ?? {})) if (operation.features) out[id] = operation.features;
  }
  return out;
}

/** Reads the spec and builds everything that will be generated, without touching the disk. */
export async function prepare(options: Pick<GenerateOptions, "cwd" | "from" | "operations" | "api" | "layouts" | "features" | "tables" | "tableFeatures">): Promise<Prepared> {
  const projectRoot = findProjectRoot(options.cwd);
  const loaded = await loadConfig(projectRoot);
  const api = options.api ?? loaded.config.defaultApi;
  if (!loaded.config.apis[api]) {
    throw new CliError({
      code: "API_UNKNOWN",
      message: `No API named "${api}" in ftg.config.ts.`,
      fix: `Use one of: ${Object.keys(loaded.config.apis).join(", ")}, or add "${api}" under \`apis\`.`,
    });
  }

  // A path is stored relative to the project so the provenance file is the same on every machine.
  const specSource = isUrl(options.from) ? options.from : relativePosix(projectRoot, path.resolve(options.cwd, options.from));
  const spec = await loadSpec(specSource, projectRoot);
  const infos = listOperations(spec);
  const warnings: Diagnostic[] = [];

  const byTag = new Map<string, string[]>();
  for (const id of options.operations) {
    const info = infos.find((entry) => entry.operationId === id);
    if (!info) {
      throw new CliError({
        code: "OPERATION_NOT_FOUND",
        message: `The spec has no operation "${id}".`,
        fix: `Form operations in this spec: ${infos.filter((entry) => entry.target.endsWith("form")).map((entry) => entry.operationId).join(", ") || "none"}.`,
        operation: id,
      });
    }
    byTag.set(info.tag, [...(byTag.get(info.tag) ?? []), id]);
  }
  const tablesByTag = new Map<string, string[]>();
  for (const id of options.tables ?? []) {
    const info = infos.find((entry) => entry.operationId === id);
    if (!info) {
      throw new CliError({
        code: "OPERATION_NOT_FOUND",
        message: `The spec has no operation "${id}".`,
        fix: `List operations in this spec: ${infos.filter((entry) => entry.target === "table").map((entry) => entry.operationId).join(", ") || "none"}.`,
        operation: id,
      });
    }
    tablesByTag.set(info.tag, [...(tablesByTag.get(info.tag) ?? []), id]);
    if (!byTag.has(info.tag)) byTag.set(info.tag, []);
  }

  const resources: PreparedResource[] = [];
  // One feature holds one form: a second operation needs its own feature.
  const owners = new Map<string, string>();
  const claim = (feature: string, id: string) => {
    const owner = owners.get(feature);
    if (owner && owner !== id) {
      throw new CliError({
        code: "FEATURE_TAKEN",
        message: `Feature "${feature}" already holds the form of "${owner}", so "${id}" cannot go there too.`,
        fix: `Give "${id}" its own feature: --feature ${id}=${defaultFeature(id)}`,
        operation: id,
      });
    }
    owners.set(feature, id);
  };

  for (const [tag, requested] of byTag) {
    const entity = checkName("entity", kebab(tag));
    const dir = loaded.layout.entityDir(entity);
    const previous = await readSource(path.join(dir, "model", `${entity}.source.json`));

    // Operations generated before stay recorded for this entity.
    const known = Object.keys(previous?.operations ?? {}).filter((id) => {
      // Tables are tracked separately below.
      if (previous?.operations[id]?.kind === "list") return false;
      const still = infos.some((entry) => entry.operationId === id && entry.target.endsWith("form"));
      if (!still) {
        warnings.push({
          code: "OPERATION_REMOVED",
          operation: id,
          message: `"${id}" was generated before but is no longer in the spec; its form can no longer be regenerated.`,
          fix: `Delete the feature that used "${id}" (${previous?.operations[id]?.feature ?? "unknown"}), or restore the operation in the spec.`,
        });
      }
      return still;
    });
    const ir = buildResource(spec, tag, [...new Set([...known, ...requested])], api, { defaultWidgets: loaded.config.defaultWidgets });
    warnings.push(...ir.warnings);

    for (const id of known) {
      const feature = previous?.operations[id]?.feature;
      if (feature && !requested.includes(id)) claim(feature, id);
    }

    const views: Record<string, FormView> = {};
    const layouts: Record<string, string> = {};
    const features: Record<string, string> = {};
    for (const id of requested) {
      const name = options.layouts?.[id] ?? options.layouts?.["*"] ?? previous?.operations[id]?.layout ?? defaultLayout;
      const preset = findPreset(name);
      if (!preset) {
        throw new CliError({
          code: "LAYOUT_UNKNOWN",
          message: `Unknown layout "${name}".`,
          fix: `Use one of: ${layoutPresets.map((entry) => entry.name).join(", ")}.`,
        });
      }
      const feature = checkName("feature", options.features?.[id] ?? previous?.operations[id]?.feature ?? defaultFeature(id));
      claim(feature, id);
      layouts[id] = preset.name;
      features[id] = feature;
      views[id] = buildFormView(ir, id, preset, feature);
    }
    // Tables of this entity. Earlier ones keep their feature folder.
    const wanted = tablesByTag.get(tag) ?? [];
    for (const [id, before] of Object.entries(previous?.operations ?? {})) {
      if (before.kind === "list" && before.feature && !wanted.includes(id)) claim(before.feature, id);
    }
    const tables: PreparedResource["tables"] = [];
    for (const id of wanted) {
      const list = buildList(spec, id, api);
      warnings.push(...list.warnings);
      const feature = checkName("feature", options.features?.[id] ?? previous?.operations[id]?.feature ?? defaultFeature(id));
      claim(feature, id);
      const names = options.tableFeatures?.[id] ?? options.tableFeatures?.["*"] ?? previous?.operations[id]?.features ?? defaultFeatures(list);
      // Editing in place is described from the endpoint that saves one row.
      const editFeature = ["row-edit", "batch-edit"].find((name) => names.includes(name));
      const wantsEdit = Boolean(editFeature) && Boolean(list.query.update);
      const edit = wantsEdit ? editFor(spec, list, api, loaded.config.defaultWidgets) : undefined;
      if (wantsEdit && !edit) {
        throw new CliError({
          code: "TABLE_FEATURE_UNAVAILABLE",
          message: `"${editFeature}" cannot be used on "${id}": "${list.query.update?.operationId}" has no JSON request body to build the inputs from.`,
          fix: `Leave "${editFeature}" out, or document the request body of the update endpoint.`,
          operation: id,
        });
      }
      const view = buildTableView(list, feature, names, edit);
      warnings.push(...view.warnings, ...(edit?.warnings ?? []).filter((warning) => warning.code !== "INLINE_SCHEMA"));
      tables.push({ id, ir: list, view });
    }
    // With no form to take it from, the entity schema is what the list returns.
    if (Object.keys(ir.operations).length === 0 && tables[0]) ir.model = tables[0].ir.model;
    resources.push({ ir, entity, dir, previous, requested, views, layouts, features, tables });
  }

  return { loaded, spec, specSource, api, resources, warnings };
}

const VITE_CONFIGS = ["vitest.config", "vite.config"].flatMap((name) => ["ts", "mts", "cts", "js", "mjs", "cjs"].map((ext) => `${name}.${ext}`));

/** Whether Vitest already has a config to read: its own, or the project's Vite config. */
export function hasViteConfig(projectRoot: string): boolean {
  return VITE_CONFIGS.some((name) => existsSync(path.join(projectRoot, name))) || existsSync(path.join(projectRoot, "vitest.workspace.ts"));
}

/**
 * The least a project needs to run the generated tests: a browser-like environment, JSX compiled
 * whatever tsconfig says, and the import aliases of tsconfig.
 */
export function vitestConfigFile(projectRoot: string): string {
  const aliases = tsAliases(projectRoot).map((alias) => `      ${JSON.stringify(alias.prefix)}: path.join(root, ${JSON.stringify(relativePosix(projectRoot, alias.dir))}),`);
  return `// Written by ftg, because the generated tests need a Vitest config and the project had none.
// Yours from here on: ftg never rewrites it.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

// Compile JSX whatever tsconfig says (Next.js sets "jsx": "preserve", which a test runner cannot run).
// Vite 8 reads \`oxc\`, older versions \`esbuild\`.
const jsx: Record<string, unknown> = { esbuild: { jsx: "automatic" }, oxc: { jsx: { runtime: "automatic" } } };

export default defineConfig({
  ...jsx,
  resolve: {
    alias: {
${aliases.join("\n")}
    },
  },
  test: {
    // Forms and tables are drawn into a simulated browser page.
    environment: "jsdom",
  },
});
`;
}

export async function runGenerate(options: GenerateOptions): Promise<CommandResult> {
  const prepared = await prepare(options);
  const { loaded, spec, specSource, api } = prepared;
  const projectRoot = loaded.projectRoot;
  const rel = (absolute: string) => relativePosix(projectRoot, absolute);

  const files: PlannedFile[] = [];
  const forms: GeneratedForm[] = [];
  const tables: GeneratedTable[] = [];
  const messages: Record<string, string> = {};
  // Tests are written in the project's own runner. Without one there is nothing to run them with.
  const testWarnings: Diagnostic[] = [];
  let runner: TestRunner | undefined;
  if (options.tests !== false) {
    runner = dependencyAvailable(projectRoot, "vitest") ? "vitest" : dependencyAvailable(projectRoot, "jest") ? "jest" : undefined;
    if (!runner) {
      testWarnings.push({
        code: "TEST_RUNNER_MISSING",
        message: "No test file was written: the project has neither Vitest nor Jest.",
        fix: `Install a runner (npm i -D ${testDependencies.vitest.join(" ")}) and run the command again, or pass --no-tests.`,
      });
    } else {
      // Tests that cannot start are no use: a project with Vitest but no config gets a minimal one, once.
      if (runner === "vitest" && !hasViteConfig(projectRoot)) {
        const configPath = path.join(projectRoot, "vitest.config.mts");
        files.push({ path: configPath, rel: rel(configPath), content: vitestConfigFile(projectRoot), kind: "once" });
      }
      const missing = testDependencies[runner].filter((name) => !dependencyAvailable(projectRoot, name));
      if (missing.length > 0) {
        testWarnings.push({
          code: "TEST_DEPS_MISSING",
          message: `The generated tests need packages the project does not have: ${missing.join(", ")}.`,
          fix: `npm i -D ${missing.join(" ")}`,
        });
      }
    }
  }

  // Which entity's provenance tracks which file, and which export each index file must have.
  const owned = new Map<PreparedResource, Set<string>>();
  const expectedExports: { rel: string; name: string; line: string }[] = [];

  for (const resource of prepared.resources) {
    const { ir, entity, dir, previous } = resource;
    const mine = new Set<string>();
    owned.set(resource, mine);
    const add = (absolute: string, content: string, kind: PlannedFile["kind"]) => {
      const relative = rel(absolute);
      mine.add(relative);
      files.push({ path: absolute, rel: relative, content: localizeImports(projectRoot, absolute, content), kind, recordedHash: previous?.files[relative] });
      return relative;
    };

    // The model is the entity's schema and nothing else; every feature of this entity shares it.
    const modelPath = path.join(dir, "model", `${entity}.model`);
    add(`${modelPath}.gen.ts`, modelGenFile(ir, specSource), "generated");
    add(`${modelPath}.ts`, modelFile(ir), "once");
    const entityIndex = add(path.join(dir, "index.ts"), entityIndexFile(ir), "once");
    // What a form or table imports the model from: the model file, or the entity's public entry (`entityImports: "entry"`).
    const modelImport = loaded.config.entityImports === "entry" ? dir : modelPath;
    expectedExports.push({ rel: entityIndex, name: modelExport(ir), line: localizeImports(projectRoot, path.join(dir, "index.ts"), entityIndexFile(ir)).trim() });

    // Each form belongs to its own feature.
    for (const id of resource.requested) {
      const view = resource.views[id] as FormView;
      const featureDir = loaded.layout.featureDir(view.feature);
      const formPath = path.join(featureDir, "model", `${view.feature}.form.ts`);
      const uiPath = path.join(featureDir, "ui", `${view.componentFile}.tsx`);
      // The endpoint, request body and transforms are the feature's own API contract.
      add(path.join(featureDir, "api", `${view.feature}.api.gen.ts`), apiGenFile(ir, id, view, specSource), "generated");
      add(path.join(featureDir, "api", `${view.feature}.api.ts`), apiFile(view), "once");
      const form = add(formPath, formFile(ir, id, view, importSpecifier(projectRoot, formPath, modelImport, true)), "editable");
      const component = add(uiPath, formUiFile(view), "once");
      const featureIndex = add(path.join(featureDir, "index.ts"), featureIndexFile(view), "once");
      expectedExports.push({ rel: featureIndex, name: view.componentName, line: localizeImports(projectRoot, path.join(featureDir, "index.ts"), featureIndexFile(view)).split("\n")[0] as string });
      Object.assign(messages, view.messages);
      let test: string | undefined;
      if (runner) {
        // Beside the component, as feature tests are in the project structure.
        const testPath = path.join(featureDir, "ui", `${view.componentFile}.test.tsx`);
        const conventions = path.resolve(projectRoot, (loaded.config.apis[api]?.conventions ?? "").replace(/\.tsx?$/, ""));
        const built = buildFormTest(ir, id, view, runner, { conventions: importSpecifier(projectRoot, testPath, conventions, true) });
        testWarnings.push(...built.warnings);
        test = add(testPath, built.content, "editable");
      }
      forms.push({ entity, feature: view.feature, operation: id, id: view.id, file: form, component, ...(test ? { test } : {}), layout: resource.layouts[id] as string, exportName: view.exportName });
    }

    // Each table is its own feature too: the list contract, the table schema and a thin component.
    for (const entry of resource.tables) {
      const { view } = entry;
      const featureDir = loaded.layout.featureDir(view.feature);
      const tablePath = path.join(featureDir, "model", `${view.feature}.table.ts`);
      add(path.join(featureDir, "api", `${view.feature}.api.gen.ts`), queryGenFile(entry.ir, view, specSource), "generated");
      add(path.join(featureDir, "api", `${view.feature}.api.ts`), queryFile(view), "once");
      const tableRel = add(tablePath, tableFile(entry.ir, view, modelExport(ir), importSpecifier(projectRoot, tablePath, modelImport, true)), "editable");
      const component = add(path.join(featureDir, "ui", `${view.componentFile}.tsx`), tableUiFile(view), "once");
      const featureIndex = add(path.join(featureDir, "index.ts"), tableIndexFile(view), "once");
      expectedExports.push({ rel: featureIndex, name: view.componentName, line: localizeImports(projectRoot, path.join(featureDir, "index.ts"), tableIndexFile(view)).split("\n")[0] as string });
      Object.assign(messages, view.messages);
      // Beside the component, like a form's test.
      const tableTest = runner ? add(path.join(featureDir, "ui", `${view.componentFile}.test.tsx`), buildTableTest(entry.ir, view, runner), "editable") : undefined;
      tables.push({ entity, feature: view.feature, operation: entry.id, id: view.id, file: tableRel, component, ...(tableTest ? { test: tableTest } : {}), features: view.features.map((feature) => feature.name), exportName: view.exportName });
    }
  }

  // Tables draw with more of the UI kit and need the table libraries.
  if (prepared.resources.some((resource) => resource.tables.length > 0)) {
    // The project's own kit is never installed into: what it lacks is reported on ftg.ui.ts below.
    const custom = loaded.config.ui.kit === "custom";
    let shadcn = custom ? undefined : inspectShadcn(projectRoot, { tables: true });
    if (shadcn && shadcn.missing.length > 0) {
      const args = ["add", ...shadcn.missing, "--yes"];
      if (!options.installShadcn || options.dryRun) {
        throw new CliError({
          code: "UI_COMPONENTS_MISSING",
          message: `Tables need these UI components, which the project does not have: ${shadcn.missing.join(", ")}.`,
          fix: `Run the command again with --install-shadcn to add them, or run \`${shadcnCommand(args)}\` yourself. \`ftg create\` offers to do it for you.`,
          missing: shadcn.missing,
        });
      }
      const code = await runShadcn(projectRoot, args);
      if (code !== 0) {
        throw new CliError({ code: "SHADCN_FAILED", message: `\`${shadcnCommand(args)}\` exited with code ${code}.`, fix: "Fix the error shown above, then run the command again." });
      }
      shadcn = inspectShadcn(projectRoot, { tables: true });
      if (shadcn.missing.length > 0) {
        throw new CliError({
          code: "UI_COMPONENTS_MISSING",
          message: `\`${shadcnCommand(args)}\` ran, but these components are still missing: ${shadcn.missing.join(", ")}.`,
          fix: `Check the \`ui\` alias in components.json, add the components with \`${shadcnCommand(["add", ...shadcn.missing])}\`, then run the command again.`,
          missing: shadcn.missing,
        });
      }
    }
    if (shadcn) assertBaseUiAdaptable(projectRoot, shadcn, { tables: true });
    const uiPath = path.join(loaded.root, "ftg.ui.ts");
    if (existsSync(uiPath)) {
      const current = await readFile(uiPath, "utf8");
      const kit = shadcn ? planTableUi(current, loaded.config.ui.importPath, shadcn.base) : planCustomTableUi(current, loaded.config.ui.importPath);
      if (kit.action === "upgrade") files.push({ path: uiPath, rel: rel(uiPath), content: kit.content, kind: "generated" });
      else if (kit.action === "manual") {
        testWarnings.push({
          code: "UI_KIT_INCOMPLETE",
          message: `${rel(uiPath)} was edited by hand and lacks the components tables draw with, so it was left alone.`,
          fix: `Add to it: ${kit.lines.join(" ")}`,
        });
      }
    }
    const libraries = ["@tanstack/react-table", "@tanstack/react-query", "nuqs"].filter((name) => !dependencyAvailable(projectRoot, name));
    if (libraries.length > 0) {
      testWarnings.push({ code: "TABLE_DEPS_MISSING", message: `Tables need packages the project does not have: ${libraries.join(", ")}.`, fix: `npm i ${libraries.join(" ")}` });
    }
  }

  // ---- choices of fields and filters that point at another record
  // Every data source the generated forms and tables name. Where the spec has a list of those
  // records, ftg writes how to load them; the rest stay the project's to write, and are named once.
  /** Each data source by name, with the list endpoint the spec names for it, if it does. */
  const wantedSources = new Map<string, string | undefined>();
  for (const resource of prepared.resources) {
    for (const id of resource.requested) {
      const written = resource.ir.operations[id]?.write.fields ?? {};
      for (const view of (resource.views[id] as FormView).sections.flatMap((section) => section.fields)) {
        if (view.dataSource) wantedSources.set(view.dataSource, written[view.name]?.relation?.list ?? wantedSources.get(view.dataSource));
        for (const column of view.columns ?? []) if (column.dataSource && !wantedSources.has(column.dataSource)) wantedSources.set(column.dataSource, undefined);
      }
    }
    for (const entry of resource.tables) {
      for (const filter of entry.view.filters) if (filter.dataSource && !wantedSources.has(filter.dataSource)) wantedSources.set(filter.dataSource, undefined);
      for (const view of entry.view.edit?.fields ?? []) if (view.dataSource) wantedSources.set(view.dataSource, entry.view.edit?.operation.write.fields[view.name]?.relation?.list ?? wantedSources.get(view.dataSource));
    }
  }
  const generatedSources: { name: string; operation: string; file: string }[] = [];
  const optionFiles = new Map<string, { exportName: string; name: string }>();
  for (const scanRoot of loaded.layout.scanRoots) {
    for (const file of findFiles(scanRoot, [".options.gen.ts"])) {
      const known = readOptionsFile(file);
      if (known) optionFiles.set(file, known);
    }
  }
  for (const name of [...wantedSources.keys()].sort()) {
    const planned = planOptions(spec, name, api, wantedSources.get(name));
    if (!planned) continue;
    const file = path.join(loaded.layout.entityDir(checkName("entity", planned.entity)), "api", `${planned.fileName}.ts`);
    files.push({ path: file, rel: rel(file), content: localizeImports(projectRoot, file, optionsGenFile(planned, specSource)), kind: "generated" });
    optionFiles.set(file, { exportName: planned.exportName, name });
    generatedSources.push({ name, operation: planned.def.operation, file: rel(file) });
    testWarnings.push(...planned.warnings);
  }
  const optionsIndex = path.join(loaded.root, "options.gen.ts");
  const firstOptions = optionFiles.size > 0 && !existsSync(optionsIndex);
  if (optionFiles.size > 0) {
    const entries = [...optionFiles.entries()].map(([file, known]) => ({ exportName: known.exportName, specifier: importSpecifier(projectRoot, optionsIndex, file.replace(/\.ts$/, ""), true) }));
    files.push({ path: optionsIndex, rel: rel(optionsIndex), content: localizeImports(projectRoot, optionsIndex, optionsIndexFile(entries)), kind: "generated" });
  }
  const loadable = new Set([...[...optionFiles.values()].map((known) => known.name), ...(loaded.config.registry?.dataSources ?? [])]);
  const unregistered = [...wantedSources.keys()].filter((name) => !loadable.has(name)).sort();
  if (firstOptions) {
    testWarnings.push({
      code: "OPTIONS_NOT_WIRED",
      message: `${rel(optionsIndex)} now lists the choices ftg can load by itself (${generatedSources.map((source) => source.name).join(", ")}), but the provider does not get them yet.`,
      fix: `Once: import { options } from "${importSpecifier(projectRoot, path.join(projectRoot, "src", "app.tsx"), optionsIndex.replace(/\.ts$/, ""), true)}" and pass <FtgProvider options={options} …>.`,
    });
  }
  if (unregistered.length > 0) {
    testWarnings.push({
      code: "DATA_SOURCES_TO_REGISTER",
      message: `The spec has no list endpoint for these choices, so they are yours to load: ${unregistered.join(", ")}.`,
      fix: `Write a loader for each and list the names in ftg.config.ts:\n${registerBlock(unregistered, `${loaded.config.root}/registry/index.ts`)}`,
    });
  }

  // Message keys are added, never changed: a translated or reworded label survives regeneration.
  const catalogPath = path.join(loaded.messagesDir, `${loaded.config.defaultLocale}.json`);
  let catalog: Record<string, string> = {};
  if (existsSync(catalogPath)) {
    try {
      catalog = JSON.parse(await readFile(catalogPath, "utf8")) as Record<string, string>;
    } catch {
      throw new CliError({
        code: "MESSAGES_UNREADABLE",
        message: `${rel(catalogPath)} is not valid JSON.`,
        fix: "Fix the file, then run the command again.",
        file: rel(catalogPath),
      });
    }
  }
  const addedKeys = Object.keys(messages).filter((key) => !(key in catalog));
  if (addedKeys.length > 0) {
    for (const key of addedKeys) catalog[key] = messages[key] as string;
    files.push({ path: catalogPath, rel: rel(catalogPath), content: `${JSON.stringify(catalog, null, 2)}\n`, kind: "generated" });
  }

  const items = await plan(files, options.onConflict);
  const conflicts = items.filter((item) => item.action === "conflict");
  if (conflicts.length > 0) {
    if (!options.resolveConflict) {
      throw missingFlag(
        "on-conflict",
        `these files were edited by hand since ftg wrote them: ${conflicts.map((item) => item.rel).join(", ")}. Choose keep, replace or new.`,
      );
    }
    for (const item of conflicts) item.action = await options.resolveConflict(item);
  }

  // An index file that was already there is left alone; say what it needs to export.
  const warnings = [...prepared.warnings, ...testWarnings];
  for (const expected of expectedExports) {
    const item = items.find((entry) => entry.rel === expected.rel);
    if (item?.action === "exists" && !new RegExp(`\\b${expected.name}\\b`).test(item.current ?? "")) {
      warnings.push({
        code: "INDEX_EXPORT_MISSING",
        message: `${expected.rel} already existed and does not export ${expected.name}.`,
        fix: `Add this line to it: ${expected.line}`,
      });
    }
  }

  // Provenance is written last, once it is known which files ftg's content actually reached.
  for (const resource of prepared.resources) {
    const { ir, entity, dir, previous } = resource;
    const mine = owned.get(resource) ?? new Set<string>();
    const hashes: Record<string, string> = { ...previous?.files };
    for (const item of items) {
      if (!mine.has(item.rel)) continue;
      if (writesOwnPath(item.action) || item.action === "unchanged") hashes[item.rel] = hashText(item.content);
    }
    const operations: SourceFile["operations"] = {};
    for (const [id, operation] of Object.entries(ir.operations)) {
      const before = previous?.operations[id];
      const form = forms.find((entry) => entry.operation === id);
      operations[id] = {
        kind: operation.kind,
        method: operation.method,
        path: operation.path,
        feature: form?.feature ?? before?.feature ?? defaultFeature(id),
        form: form?.file ?? before?.form ?? "",
        layout: resource.layouts[id] ?? before?.layout ?? defaultLayout,
      };
    }
    // Tables generated before stay recorded; the ones generated now replace their entry.
    for (const [id, before] of Object.entries(previous?.operations ?? {})) {
      if (before.kind === "list" && !operations[id]) operations[id] = before;
    }
    for (const entry of resource.tables) {
      const made = tables.find((table) => table.operation === entry.id);
      operations[entry.id] = {
        kind: "list",
        method: "GET",
        path: entry.ir.query.path,
        feature: entry.view.feature,
        form: "",
        layout: "",
        table: made?.file ?? "",
        features: entry.view.features.map((feature) => feature.name),
      };
    }
    const source: SourceFile = {
      format: SCHEMA_FORMAT,
      generator: `${PACKAGE_NAME}@${FTG_VERSION}`,
      resource: ir.resource,
      api,
      spec: { source: specSource, version: spec.version, hash: spec.hash },
      operations,
      unpaired: ir.unpaired,
      files: Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b))),
    };
    const absolute = path.join(dir, "model", `${entity}.source.json`);
    const [planned] = await plan([{ path: absolute, rel: rel(absolute), content: `${JSON.stringify(source, null, 2)}\n`, kind: "generated" }]);
    if (planned) items.push(planned);
  }

  const result: CommandResult = {
    ok: true,
    command: tables.length > 0 && forms.length === 0 ? "generate table" : "generate form",
    dryRun: options.dryRun === true,
    spec: { source: specSource, version: spec.version, hash: spec.hash },
    api,
    forms,
    tables,
    files: items.map((item) => ({ path: item.action === "new" ? `${item.rel}.new` : item.rel, action: item.action })),
    messageKeysAdded: addedKeys.length,
    dataSources: { generated: generatedSources, toRegister: unregistered },
    warnings,
  };
  if (options.dryRun) return result;

  result.written = await commit(items);
  if (!isUrl(specSource)) {
    // Remembered for the next run's file picker. Failing to save it is not an error.
    try {
      await mkdir(path.dirname(statePath(projectRoot)), { recursive: true });
      await writeFile(statePath(projectRoot), `${JSON.stringify({ lastSpec: specSource })}\n`, "utf8");
    } catch {
      // ignore
    }
  }

  // The single gate: nothing generated counts until it validates.
  const validation = await runValidate({ cwd: projectRoot });
  result.validate = { ok: validation.ok, errors: validation.errors, warnings: validation.warnings };
  if (!validation.ok) {
    result.ok = false;
    result.exitCode = EXIT.validation;
  }
  return result;
}

/** The commands that reproduce a run, for CI, scripts and agents: one line for forms, one for tables. */
export function equivalentCommand(options: Pick<GenerateOptions, "from" | "operations" | "api" | "layouts" | "features" | "onConflict" | "tests" | "tables" | "tableFeatures">): string {
  const quote = (value: string) => (/[\s"'&|<>]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);
  const common = (ids: string[]) => {
    const parts: string[] = [];
    if (options.api) parts.push(`--api ${options.api}`);
    // Only features that differ from the default need saying.
    const named = ids.filter((id) => options.features?.[id] && options.features[id] !== defaultFeature(id));
    if (named.length > 0) parts.push(`--feature ${named.map((id) => `${id}=${options.features?.[id]}`).join(",")}`);
    return parts;
  };
  const tail = () => [...(options.tests === false ? ["--no-tests"] : []), ...(options.onConflict ? [`--on-conflict ${options.onConflict}`] : [])];
  const lines: string[] = [];
  if (options.operations.length > 0) {
    const parts = ["ftg generate form", `--from ${quote(options.from)}`, `--operation ${options.operations.join(",")}`, ...common(options.operations)];
    const layouts = options.operations.filter((id) => options.layouts?.[id]).map((id) => [id, options.layouts?.[id] as string] as const);
    const shared = options.layouts?.["*"];
    const same = layouts.length > 0 && layouts.every(([, name]) => name === layouts[0]?.[1]);
    if (shared) parts.push(`--layout ${shared}`);
    else if (layouts.length > 0) parts.push(`--layout ${same ? layouts[0]?.[1] : layouts.map(([id, name]) => `${id}=${name}`).join(",")}`);
    lines.push([...parts, ...tail()].join(" "));
  }
  const tables = options.tables ?? [];
  if (tables.length > 0) {
    const parts = ["ftg generate table", `--from ${quote(options.from)}`, `--operation ${tables.join(",")}`, ...common(tables)];
    const chosen = tables.filter((id) => options.tableFeatures?.[id]).map((id) => [id, (options.tableFeatures?.[id] as string[]).join("+")] as const);
    const shared = options.tableFeatures?.["*"];
    const same = chosen.length > 0 && chosen.every(([, names]) => names === chosen[0]?.[1]);
    if (shared) parts.push(`--features ${shared.join("+")}`);
    else if (chosen.length > 0) parts.push(`--features ${same ? chosen[0]?.[1] : chosen.map(([id, names]) => `${id}=${names}`).join(",")}`);
    lines.push([...parts, ...tail()].join(" "));
  }
  return lines.join("\n");
}
