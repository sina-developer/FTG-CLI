import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { styleText } from "node:util";
import * as p from "@clack/prompts";
import { createTwoFilesPatch } from "diff";
import { defaultFeature, equivalentCommand, prepare, previousFeatures, previousTableFeatures, runGenerate, type GenerateOptions } from "../actions/generate";
import { runInit, WHY_SHADCN } from "../actions/init";
import { sketchForm } from "../gen/ascii";
import { defaultLayout, layoutPresets } from "../gen/layouts";
import { buildTableView, editFor, featureChoices, sketchTable, type TableView } from "../gen/table";
import { buildList } from "../openapi/list";
import { assertBaseUiAdaptable, inspectShadcn, planCustomTableUi, planTableUi, runShadcn, shadcnCommand } from "../project/shadcn";
import { listOperations } from "../openapi/ir";
import { loadSpec } from "../openapi/load";
import { findProjectRoot, loadConfig, readState } from "../project/config";
import { detectWorkspace, findSpecs, hasDependency, readPackageJson } from "../project/detect";
import { isValidName } from "../project/layout";
import { SCHEMA_FORMAT } from "../../core/version";
import { CliError, EXIT, type Problem } from "../util/output";
import { isUrl, normalizeTypedPath, relativePosix } from "../util/paths";
import { openBrowser, previewAvailability, startPreview, type PreviewHandle } from "../preview/server";
import type { PreviewSource } from "../preview/page";
import { tree, type ConflictPolicy, type PlanItem } from "../write";

const OTHER = "\u0000other";

/** Stops the wizard on Ctrl+C or Esc. Files are only written at the very end, so nothing is half-done. */
function answer<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel("Cancelled. No form files were written.");
    process.exit(EXIT.ok);
  }
  return value as Exclude<T, symbol>;
}

function colorDiff(patch: string): string {
  return patch
    .split("\n")
    .slice(2)
    .map((line) => (line.startsWith("+") ? styleText("green", line) : line.startsWith("-") ? styleText("red", line) : line.startsWith("@@") ? styleText("cyan", line) : line))
    .join("\n");
}

function printProblems(title: string, problems: Problem[], kind: "error" | "warn") {
  if (problems.length === 0) return;
  const lines = problems.map((problem) => `${problem.file ? `${problem.file}: ` : ""}${problem.message}${problem.fix ? `\n  Fix: ${problem.fix}` : ""}`);
  p.log[kind](`${title}\n${lines.join("\n")}`);
}

/**
 * `ftg create`: asks what to build, then runs the same code as `ftg generate form` and prints
 * the one-line command that reproduces it. It holds no generation logic of its own.
 */
export async function runCreate(options: { cwd: string; dryRun?: boolean }): Promise<number> {
  p.intro(styleText(["bold", "inverse"], " ftg create "));

  // 1. Which project. In a monorepo, ask which app shows the forms.
  let projectRoot = findProjectRoot(options.cwd);
  const workspace = detectWorkspace(projectRoot);
  if (workspace && !hasDependency(readPackageJson(projectRoot), "react")) {
    if (workspace.apps.length === 0) {
      throw new CliError({ code: "WORKSPACE_ROOT", message: `${projectRoot} is a monorepo root (${workspace.marker}) and no React app was found in it.`, fix: "Run ftg inside the app folder, or pass --cwd <app folder>." });
    }
    const app = answer(
      await p.select({
        message: `This is a monorepo (${workspace.marker}). Which app are the forms for?`,
        options: workspace.apps.map((entry) => ({ value: entry.dir, label: entry.name, hint: entry.dir })),
      }),
    );
    projectRoot = path.join(projectRoot, app);
  }

  // 2. Setup. Asks for the root folder on the first run only; afterwards ftg.config.ts answers.
  const setup = await runInit({
    cwd: projectRoot,
    dryRun: options.dryRun,
    ask: {
      root: async (suggested) =>
        answer(
          await p.text({
            message: "Folder for ftg's shared wiring (UI kit, API conventions)? Forms go into your features. Asked once.",
            placeholder: suggested,
            defaultValue: suggested,
          }),
        ),
      shadcn: async (what, command, components) => {
        p.note(
          what === "init"
            ? `${WHY_SHADCN}\n\nThis project does not have it yet (no components.json).`
            : `The forms need these shadcn/ui components, which the project does not have yet:\n  ${components.join(", ")}`,
          what === "init" ? "shadcn/ui is required" : "Missing components",
        );
        return answer(await p.confirm({ message: `Run \`${command}\` now?` }));
      },
    },
  });
  const created = (setup.files as { path: string; action: string }[]).filter((file) => file.action === "create");
  if (created.length > 0) {
    p.log.success(`${options.dryRun ? "Would set up" : "Set up"} ftg in ${setup.root as string}:\n${tree(created.map((file) => file.path))}`);
    if (options.dryRun) {
      p.outro("Dry run: setup is needed first. Run `ftg init`, then `ftg create --dry-run` again.");
      return EXIT.ok;
    }
  }
  const loaded = await loadConfig(projectRoot);

  // 3. What to build.
  const what = answer(
    await p.select({
      message: "What do you want to generate?",
      options: [
        { value: "form", label: "Forms", hint: "from POST, PUT and PATCH endpoints" },
        { value: "table", label: "Tables", hint: "from GET list endpoints" },
        { value: "both", label: "Both", hint: "pick forms and tables from one list" },
      ],
    }),
  );

  // 4. The OpenAPI file: found specs first, then a typed, pasted or dragged path.
  const state = readState(projectRoot);
  const remembered = [state.lastSpec, loaded.config.apis[loaded.config.defaultApi]?.spec].filter((entry): entry is string => Boolean(entry));
  const candidates = [...new Set([...remembered.filter((entry) => isUrl(entry) || existsSync(path.resolve(projectRoot, entry))), ...findSpecs(projectRoot)])];
  let from: string = OTHER;
  if (candidates.length > 0) {
    from = answer(
      await p.select({
        message: "Which OpenAPI file?",
        initialValue: candidates[0],
        options: [
          ...candidates.map((entry) => ({ value: entry, label: entry, hint: entry === state.lastSpec ? "used last time" : undefined })),
          { value: OTHER, label: "Other path or URL…", hint: "type it, paste it or drag the file here" },
        ],
      }),
    );
  } else {
    p.log.info("No OpenAPI file found in openapi/, specs/, api/, docs/ or the project root.");
  }
  if (from === OTHER) {
    const typed = answer(
      await p.text({
        message: "Path or URL of the OpenAPI file (you can drag the file into the terminal):",
        validate: (value) => {
          const cleaned = normalizeTypedPath(value ?? "");
          if (!cleaned) return "Enter a path or a URL.";
          if (!isUrl(cleaned) && !existsSync(path.resolve(projectRoot, cleaned))) return `File not found: ${path.resolve(projectRoot, cleaned)}`;
          return undefined;
        },
      }),
    );
    const cleaned = normalizeTypedPath(typed);
    from = isUrl(cleaned) ? cleaned : relativePosix(projectRoot, path.resolve(projectRoot, cleaned));
  }

  const spec = await loadSpec(from, projectRoot);
  const operations = listOperations(spec);
  const formable = operations.filter((operation) => operation.target.endsWith("form") && operation.operationId);
  const listable = operations.filter((operation) => operation.target === "table" && operation.operationId);
  const offered = [...(what === "table" ? [] : formable), ...(what === "form" ? [] : listable)];
  p.log.info(`${spec.title || from} ${spec.version ? `v${spec.version}` : ""}: ${operations.length} endpoints, ${formable.length} can become forms, ${listable.length} can become tables.`);
  if (offered.length === 0) {
    throw new CliError({
      code: "NO_OPERATIONS",
      message: what === "table" ? "This spec has no GET list endpoint with an operationId." : "This spec has no POST, PUT or PATCH endpoint with a JSON body and an operationId.",
      fix: "Check the spec against docs/openapi-backend-rules.md in the ftg package (sections 2 to 4 and 10).",
    });
  }

  let api = loaded.config.defaultApi;
  const apiNames = Object.keys(loaded.config.apis);
  if (apiNames.length > 1) {
    api = answer(await p.select({ message: "Which API (backend) does this spec belong to?", initialValue: api, options: apiNames.map((name) => ({ value: name, label: name })) }));
  }

  // 5. Endpoints, grouped by resource (tag). Typing filters the list.
  const sorted = [...offered].sort((a, b) => a.tag.localeCompare(b.tag));
  const chosen = answer(
    await p.autocompleteMultiselect({
      message: "Which endpoints? (type to search, space to select)",
      placeholder: "Search by resource, path or operation…",
      required: true,
      maxItems: 12,
      options: sorted.map((operation) => ({
        value: operation.operationId,
        label: `${operation.tag} · ${operation.method} ${operation.path}`,
        hint: `${operation.target === "table" ? "table" : operation.target === "create-form" ? "create form" : "edit form"} · ${operation.operationId}${operation.deprecated ? " · deprecated" : ""}`,
      })),
    }),
  );

  // 6. Each form lives in its own feature folder; then a layout, previewed as a sketch.
  const chosenForms = chosen.filter((id) => formable.some((operation) => operation.operationId === id));
  const chosenTables = chosen.filter((id) => listable.some((operation) => operation.operationId === id));
  const chosenTags = [...new Set(offered.filter((operation) => chosen.includes(operation.operationId)).map((operation) => operation.tag))];
  const before = await previousFeatures(projectRoot, chosenTags);

  // Tables draw with more of the UI kit than forms; add what is missing before going on.
  // The project's own kit is never installed into; `ftg generate` reports what its ftg.ui.ts lacks.
  if (chosenTables.length > 0 && loaded.config.ui.kit === "shadcn") {
    const kit = inspectShadcn(projectRoot, { tables: true });
    if (kit.missing.length > 0) {
      const args = ["add", ...kit.missing, "--yes"];
      p.note(`Tables need these shadcn/ui components, which the project does not have yet:\n  ${kit.missing.join(", ")}`, "Missing components");
      const agreed = options.dryRun ? false : answer(await p.confirm({ message: `Run \`${shadcnCommand(args)}\` now?` }));
      if (!agreed) {
        throw new CliError({ code: "SHADCN_REQUIRED", message: `Tables cannot be generated without: ${kit.missing.join(", ")}. Nothing was changed.`, fix: `Run \`${shadcnCommand(args)}\` yourself, then run ftg create again.` });
      }
      const code = await runShadcn(projectRoot, args);
      if (code !== 0) throw new CliError({ code: "SHADCN_FAILED", message: `\`${shadcnCommand(args)}\` exited with code ${code}.`, fix: "Fix the error shown above, then run ftg create again." });
    }
    if (!options.dryRun) assertBaseUiAdaptable(projectRoot, inspectShadcn(projectRoot, { tables: true }), { tables: true });
  }
  const features: Record<string, string> = {};
  const layouts: Record<string, string> = {};
  // The sketch always shows. The live page is offered where it can run (Vite in the project).
  const live = previewAvailability(projectRoot);
  let livePreview: PreviewHandle | undefined;
  for (const id of chosenForms) {
    const suggested = before[id] ?? defaultFeature(id);
    const feature = answer(
      await p.text({
        message: `Feature folder for ${id}? (${loaded.config.paths.feature.replace("{feature}", "<name>")})`,
        placeholder: suggested,
        defaultValue: suggested,
        validate: (value) => {
          const name = (value ?? "").trim() || suggested;
          if (!isValidName(name)) return "Use lowercase kebab-case, for example create-user.";
          if (Object.values(features).includes(name)) return "Another form in this run already uses that feature. One feature holds one form.";
          return undefined;
        },
      }),
    );
    features[id] = feature.trim() || suggested;
    let initial = defaultLayout;
    for (;;) {
      const preset = answer(
        await p.select({
          // Say where the live preview is: it comes with the next question, once there is a layout to show.
          message: live.server && !livePreview ? `Layout for ${id}? (pick one; the next step shows a sketch and can open it live in the browser)` : `Layout for ${id}?`,
          initialValue: initial,
          options: layoutPresets.map((entry) => ({ value: entry.name, label: entry.title, hint: entry.description })),
        }),
      );
      const preview = await prepare({ cwd: projectRoot, from, operations: [id], api, layouts: { [id]: preset }, features: { [id]: features[id] as string } });
      const resource = preview.resources[0];
      const view = resource?.views[id];
      const fields = resource?.ir.operations[id]?.write.fields;
      if (view && fields) p.note(sketchForm(view, fields, `${id} · ${preset}`), "Preview (sketch)");
      // The form as it would be generated, shown before any file is written.
      const candidate: PreviewSource | undefined =
        view && resource?.ir.operations[id]
          ? {
              kind: "inline",
              title: `${features[id]} · ${preset}`,
              form: { format: SCHEMA_FORMAT, id: view.id, model: resource.ir.model, operation: resource.ir.operations[id], layout: view.layout, sections: view.sections, rules: [], submit: view.submit },
            }
          : undefined;
      if (livePreview && candidate) {
        livePreview.update(candidate);
        p.log.info(`Live preview updated: ${livePreview.url}`);
      }
      let keep: "yes" | "no" | "live" = "live";
      while (keep === "live") {
        keep = answer(
          await p.select<"yes" | "no" | "live">({
            message: "Use this layout?",
            options: [
              { value: "yes", label: "Yes, use it" },
              { value: "no", label: "No, try another" },
              ...(live.server && !livePreview && candidate
                ? [{ value: "live" as const, label: "Open live preview", hint: live.browser ? "in your browser, with your components and theme" : "starts it and prints the URL (no desktop browser here)" }]
                : []),
            ],
          }),
        );
        if (keep === "live" && candidate) {
          try {
            livePreview = await startPreview(loaded, candidate);
            if (live.browser) openBrowser(livePreview.url);
            p.log.success(`Live preview: ${livePreview.url}${livePreview.css ? "" : "\nNo global stylesheet was found, so the page uses plain Tailwind without your theme."}`);
          } catch (error) {
            p.log.warn(`The live preview could not start: ${error instanceof Error ? error.message : String(error)}`);
            livePreview = undefined;
            live.server = false;
          }
        }
      }
      if (keep === "yes") {
        layouts[id] = preset;
        break;
      }
      initial = preset;
    }
  }

  await livePreview?.close().catch(() => undefined);

  // 6b. Each table lives in its own feature folder too; then what it offers, shown as a sketch.
  const tableFeatures: Record<string, string[]> = {};
  let tablePreview: PreviewHandle | undefined;
  const beforeTables = chosenTables.length > 0 ? await previousTableFeatures(projectRoot, chosenTags) : {};
  for (const id of chosenTables) {
    const suggested = before[id] ?? defaultFeature(id);
    const feature = answer(
      await p.text({
        message: `Feature folder for ${id}? (${loaded.config.paths.feature.replace("{feature}", "<name>")})`,
        placeholder: suggested,
        defaultValue: suggested,
        validate: (value) => {
          const name = (value ?? "").trim() || suggested;
          if (!isValidName(name)) return "Use lowercase kebab-case, for example list-users.";
          if (Object.values(features).includes(name)) return "Something else in this run already uses that feature. One feature holds one form or table.";
          return undefined;
        },
      }),
    );
    features[id] = feature.trim() || suggested;

    const list = buildList(spec, id, api);
    const choices = featureChoices(list);
    const usable = new Set(choices.filter((choice) => !choice.unavailable).map((choice) => choice.name));
    let picked = (beforeTables[id] ?? choices.filter((choice) => choice.default).map((choice) => choice.name)).filter((name) => usable.has(name));
    for (;;) {
      picked = answer(
        await p.multiselect<string>({
          message: `What should the ${id} table offer? (space to toggle, enter to confirm)`,
          initialValues: picked,
          required: false,
          options: choices.map((choice) => ({
            value: choice.name,
            label: `${choice.group} · ${choice.title}`,
            // What the endpoint cannot do is shown, with the reason, but cannot be picked.
            hint: choice.unavailable ? `not available: ${choice.unavailable}` : choice.description,
            disabled: Boolean(choice.unavailable),
          })),
        }),
      );
      let view: TableView;
      try {
        view = buildTableView(list, features[id] as string, picked, picked.includes("row-edit") || picked.includes("batch-edit") ? editFor(spec, list, api, loaded.config.defaultWidgets) : undefined);
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        p.log.warn(`${error.problem.message}${error.problem.fix ? `\n${error.problem.fix}` : ""}`);
        continue;
      }
      p.note(sketchTable(view, id), "Preview (sketch)");
      // The table as it would be generated, shown before any table file is written.
      const candidate: PreviewSource = {
        kind: "inline",
        title: features[id] as string,
        table: { format: SCHEMA_FORMAT, id: view.id, model: list.model, query: list.query, columns: view.columns, filters: view.filters, rowActions: view.rowActions, features: view.features, pageSizes: view.pageSizes, pageSize: view.pageSize, density: "comfortable", empty: view.empty, ...(view.edit ? { edit: { operation: view.edit.operation, fields: view.edit.fields } } : {}) },
      };
      if (tablePreview) {
        tablePreview.update(candidate);
        p.log.info(`Live preview updated: ${tablePreview.url}`);
      }
      let keep: boolean | "live" = "live";
      while (keep === "live") {
        keep = answer(
          await p.select<boolean | "live">({
            message: "Use these features?",
            options: [
              { value: true, label: "Yes, use them" },
              { value: false, label: "No, change them" },
              ...(live.server && !tablePreview
                ? [{ value: "live" as const, label: "Open live preview", hint: live.browser ? "in your browser, with your components, theme and sample rows" : "starts it and prints the URL (no desktop browser here)" }]
                : []),
            ],
          }),
        );
        if (keep === "live") {
          try {
            // The page draws with ftg.ui.ts, so it needs the table components now rather than at the end.
            const uiPath = path.join(loaded.root, "ftg.ui.ts");
            const current = readFileSync(uiPath, "utf8");
            const kit =
              loaded.config.ui.kit === "custom"
                ? planCustomTableUi(current, loaded.config.ui.importPath)
                : planTableUi(current, loaded.config.ui.importPath, inspectShadcn(projectRoot).base);
            if (kit.action === "manual") throw new Error(`ftg.ui.ts was edited by hand and lacks the table components. Add: ${kit.lines.join(" ")}`);
            if (kit.action === "upgrade") {
              writeFileSync(uiPath, kit.content, "utf8");
              p.log.info(`Added the table components to ${relativePosix(projectRoot, uiPath)}.`);
            }
            tablePreview = await startPreview(loaded, candidate);
            if (live.browser) openBrowser(tablePreview.url);
            p.log.success(`Live preview: ${tablePreview.url}${tablePreview.css ? "" : "\nNo global stylesheet was found, so the page uses plain Tailwind without your theme."}`);
          } catch (error) {
            p.log.warn(`The live preview could not start: ${error instanceof Error ? error.message : String(error)}`);
            tablePreview = undefined;
            live.server = false;
          }
        }
      }
      if (keep) {
        tableFeatures[id] = view.features.map((entry) => entry.name);
        break;
      }
    }
  }

  await tablePreview?.close().catch(() => undefined);

  // 7. Hand-edited files are never replaced without asking.
  let forAll: ConflictPolicy | undefined;
  let asked = 0;
  const resolveConflict = async (item: PlanItem): Promise<ConflictPolicy> => {
    if (forAll) return forAll;
    for (;;) {
      const choice = answer(
        await p.select<ConflictPolicy | "diff">({
          message: `${item.rel} was edited by hand since ftg wrote it. What now?`,
          options: [
            { value: "keep", label: "Keep mine", hint: "leave the file as it is" },
            { value: "replace", label: "Replace", hint: "overwrite with the newly generated version" },
            { value: "diff", label: "Show diff", hint: "see what would change, then decide" },
            { value: "new", label: "Write as .new", hint: `save the generated version as ${path.basename(item.rel)}.new` },
          ],
        }),
      );
      if (choice === "diff") {
        p.note(colorDiff(createTwoFilesPatch("yours", "generated", item.current ?? "", item.content, "", "", { context: 2 })), item.rel);
        continue;
      }
      asked += 1;
      if (asked === 1 && answer(await p.confirm({ message: "Apply this choice to every other edited file in this run?", initialValue: false }))) {
        forAll = choice;
      }
      return choice;
    }
  };

  const generateOptions: GenerateOptions = { cwd: projectRoot, from, operations: chosenForms, tables: chosenTables, tableFeatures, api, layouts, features, dryRun: options.dryRun, resolveConflict };
  const result = await runGenerate(generateOptions);

  const files = result.files as { path: string; action: string }[];
  const touched = files.filter((file) => ["create", "overwrite", "replace", "new"].includes(file.action));
  if (touched.length > 0) p.log.success(`${options.dryRun ? "Would write" : "Wrote"} ${touched.length} files:\n${tree(touched.map((file) => file.path))}`);
  else p.log.info("Everything is already up to date.");
  const kept = files.filter((file) => file.action === "keep");
  if (kept.length > 0) p.log.info(`Kept your version of:\n${kept.map((file) => `  ${file.path}`).join("\n")}`);

  printProblems("Check these:", result.warnings as Problem[], "warn");
  const validation = result.validate as { ok: boolean; errors: Problem[]; warnings: Problem[] } | undefined;
  if (validation) {
    printProblems("ftg validate found problems:", validation.errors, "error");
    const seen = new Set((result.warnings as Problem[]).map((problem) => problem.message));
    printProblems("ftg validate notes:", validation.warnings.filter((problem) => !seen.has(problem.message)), "warn");
    if (validation.ok) p.log.success("ftg validate passed.");
  }

  const policy = forAll ?? undefined;
  p.note(equivalentCommand({ from, operations: chosenForms, tables: chosenTables, tableFeatures, api: apiNames.length > 1 ? api : undefined, layouts, features, onConflict: policy }), "Same thing without questions (CI, scripts, agents)");
  p.outro(options.dryRun ? "Dry run: nothing was written." : result.ok ? "Done." : "Generated, but validation failed. See the problems above.");
  return result.ok ? EXIT.ok : EXIT.validation;
}
