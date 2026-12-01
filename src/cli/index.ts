import path from "node:path";
import { styleText } from "node:util";
import * as p from "@clack/prompts";
import { defineCommand, runMain } from "citty";
import { FTG_VERSION } from "../core/version";
import { runAccessInventory, runAccessList, runAccessRemove, runAccessSet, runAccessSync, type AccessChange } from "./actions/access";
import { runGenerate } from "./actions/generate";
import { runInit, WHY_SHADCN } from "./actions/init";
import { runApiDiff } from "./actions/api-diff";
import { runDoctor } from "./actions/doctor";
import { runTemplateApply, runTemplateDetach, runTemplateExtract, runTemplateList, runTemplateUpgrade, type ParamQuestion } from "./actions/template";
import type { ParamValue } from "../core/template";
import { listPreviewable, openGallery, openPreview } from "./actions/preview";
import { runSkill } from "./actions/skill";
import { runValidate } from "./actions/validate";
import { findProjectRoot, loadConfig } from "./project/config";
import { openBrowser, previewAvailability, TAILWIND_MISSING } from "./preview/server";
import { runAccessWizard } from "./commands/access";
import { runCreate } from "./commands/create";
import { tableFeatureMetas } from "../table-features/metas";
import { layoutPresets } from "./gen/layouts";
import { CliError, EXIT, isInteractive, missingFlag, runCommand, type CommandResult, type Problem } from "./util/output";
import { normalizeTypedPath } from "./util/paths";
import { tree, type ConflictPolicy, type PlanItem } from "./write";

const common = {
  json: { type: "boolean", description: "Print one JSON document and never ask questions" },
  cwd: { type: "string", description: "Project folder (default: the current folder)" },
} as const;
const dryRun = { "dry-run": { type: "boolean", description: "Show what would change without writing anything" } } as const;

const cwdOf = (args: { cwd?: string }) => path.resolve(args.cwd ? normalizeTypedPath(args.cwd) : process.cwd());

function printFiles(result: CommandResult) {
  const files = (result.files ?? []) as { path: string; action: string }[];
  const verb = result.dryRun ? "would " : "";
  const groups: [string, string[]][] = [
    [`${verb}create`, ["create"]],
    [`${verb}update`, ["overwrite", "replace"]],
    [`${verb}write beside yours`, ["new"]],
    [`${verb}delete`, ["delete"]],
    ["kept (edited by hand)", ["keep"]],
    ["already there", ["exists", "unchanged"]],
  ];
  for (const [label, actions] of groups) {
    const matching = files.filter((file) => actions.includes(file.action)).map((file) => file.path);
    if (matching.length > 0) console.log(`\n${styleText("bold", label)}\n${tree(matching)}`);
  }
}

function kitOf(value: string | undefined): "shadcn" | "custom" | undefined {
  if (value === undefined || value === "shadcn" || value === "custom") return value;
  throw new CliError({ code: "INVALID_KIT", message: `--kit must be shadcn or custom, got "${value}".`, fix: "Pass --kit shadcn, or --kit custom with --ui <module>." });
}

function printProblems(problems: Problem[] | undefined, mark: string) {
  for (const problem of problems ?? []) {
    console.log(`${mark} ${problem.file ? `${problem.file}: ` : ""}${problem.message}`);
    if (problem.fix) console.log(`  Fix: ${problem.fix}`);
  }
}

const init = defineCommand({
  meta: { name: "init", description: "Set up ftg in a project: shadcn/ui check, config, UI kit injection, folders" },
  args: {
    ...common,
    ...dryRun,
    root: { type: "string", description: "Folder for shared wiring: UI kit injection, API conventions, registry (default: src/ftg). Chosen once" },
    features: { type: "string", description: "Folder that holds feature folders; each form goes into its own feature (default: src/features)" },
    entities: { type: "string", description: "Folder that holds entity folders; each model goes into its entity (default: src/entities)" },
    api: { type: "string", description: "Name of the first API/backend (default: core)" },
    locales: { type: "string", description: "Comma-separated locales, the first is the default (default: en)" },
    "install-shadcn": { type: "boolean", description: "Run the shadcn CLI without asking when shadcn/ui or components are missing" },
    tables: { type: "boolean", description: "Also install the components tables draw with (table, checkbox, dropdown-menu, badge, skeleton, dialog)" },
    kit: { type: "string", description: "UI kit: shadcn (default) or custom, the project's own kit, imported from --ui. Chosen once" },
    ui: { type: "string", description: "With --kit custom: the module that exports every primitive under its contract name, e.g. @acme/ui/ftg" },
    skill: { type: "boolean", default: true, description: "Install the skill that teaches an AI assistant how to work with ftg in this project. Use --no-skill to skip" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      () =>
        runInit({
          cwd: cwdOf(args),
          root: args.root,
          features: args.features,
          entities: args.entities,
          api: args.api,
          locales: args.locales?.split(",").map((locale) => locale.trim()).filter(Boolean),
          installShadcn: args["install-shadcn"],
          tables: args.tables,
          kit: kitOf(args.kit),
          ui: args.ui,
          skill: args.skill,
          dryRun: args["dry-run"],
          ask: isInteractive(args.json)
            ? {
                root: async (suggested) => {
                  const value = await p.text({ message: "Folder for ftg's shared wiring (UI kit, API conventions)? Forms go into your features. Asked once.", placeholder: suggested, defaultValue: suggested });
                  if (p.isCancel(value)) process.exit(EXIT.ok);
                  return value;
                },
                shadcn: async (what, command, components) => {
                  p.note(what === "init" ? `${WHY_SHADCN}\n\nThis project does not have it yet (no components.json).` : `Missing shadcn/ui components: ${components.join(", ")}`, "shadcn/ui is required");
                  const value = await p.confirm({ message: `Run \`${command}\` now?` });
                  return !p.isCancel(value) && value;
                },
              }
            : undefined,
        }),
      (result) => {
        console.log(styleText("bold", `ftg ${result.dryRun ? "would be" : "is"} set up in ${result.root as string}`));
        printFiles(result);
        console.log(`\n${styleText("bold", "Next steps")}`);
        for (const step of result.nextSteps as string[]) console.log(`• ${step}`);
      },
    ),
});

function parsePairs(value: string | undefined): Record<string, string> | undefined {
  if (!value) return undefined;
  const out: Record<string, string> = {};
  for (const part of value.split(",").map((entry) => entry.trim()).filter(Boolean)) {
    const [id, name] = part.includes("=") ? part.split("=") : ["*", part];
    out[(id ?? "*").trim()] = (name ?? "").trim();
  }
  return out;
}

const generateForm = defineCommand({
  meta: { name: "form", description: "OpenAPI operation → Model in its entity folder, form in its own feature folder, message keys" },
  args: {
    ...common,
    ...dryRun,
    from: { type: "string", description: "OpenAPI file (.json/.yaml) or URL" },
    operation: { type: "string", description: "operationId(s) of POST/PUT/PATCH endpoints, comma-separated" },
    api: { type: "string", description: "Named API from ftg.config.ts (default: the default API)" },
    layout: { type: "string", description: `Layout preset: ${layoutPresets.map((preset) => preset.name).join(", ")}. One for all, or per operation: createUser=tabs,updateUser=single` },
    feature: { type: "string", description: "Feature folder per operation: createUser=create-user,updateUser=edit-user (default: the operationId in kebab-case)" },
    tests: { type: "boolean", default: true, description: "Write a test file per form in the project's runner (Vitest or Jest). Use --no-tests to skip" },
    "on-conflict": { type: "string", description: "For files edited by hand: keep, replace or new (write beside as .new)" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      async () => {
        if (!args.from) throw missingFlag("from", "the OpenAPI file to generate from. Or run `ftg create` to be guided.");
        if (!args.operation) throw missingFlag("operation", "the operationId(s) to generate forms for. Or run `ftg create` to pick from a list.");
        const policy = args["on-conflict"];
        if (policy && !["keep", "replace", "new"].includes(policy)) {
          throw new CliError({ code: "BAD_FLAG", message: `--on-conflict must be keep, replace or new, got "${policy}".`, fix: "Use one of the three values." });
        }
        return runGenerate({
          cwd: cwdOf(args),
          from: normalizeTypedPath(args.from),
          operations: args.operation.split(",").map((id) => id.trim()).filter(Boolean),
          api: args.api,
          layouts: parsePairs(args.layout),
          features: parsePairs(args.feature),
          tests: args.tests,
          onConflict: policy as ConflictPolicy | undefined,
          dryRun: args["dry-run"],
          resolveConflict: isInteractive(args.json)
            ? async (item: PlanItem) => {
                const value = await p.select<ConflictPolicy>({
                  message: `${item.rel} was edited by hand since ftg wrote it. What now?`,
                  options: [
                    { value: "keep", label: "Keep mine" },
                    { value: "replace", label: "Replace" },
                    { value: "new", label: "Write as .new" },
                  ],
                });
                if (p.isCancel(value)) process.exit(EXIT.ok);
                return value;
              }
            : undefined,
        });
      },
      (result) => {
        printFiles(result);
        console.log("");
        printProblems(result.warnings as Problem[], styleText("yellow", "!"));
        const validation = result.validate as { ok: boolean; errors: Problem[]; warnings: Problem[] } | undefined;
        if (validation) {
          printProblems(validation.errors, styleText("red", "✖"));
          printProblems(validation.warnings, styleText("yellow", "!"));
          console.log(validation.ok ? styleText("green", "✔ ftg validate passed") : styleText("red", "✖ ftg validate failed"));
        } else if (result.dryRun) console.log("Dry run: nothing was written.");
      },
    ),
});

/** `search+filters+pagination` for every table, or `listUsers=search+pagination,listOrders=virtual-scroll`. */
function parseFeatureLists(value: string | undefined): Record<string, string[]> | undefined {
  if (!value) return undefined;
  const out: Record<string, string[]> = {};
  for (const part of value.split(",").map((entry) => entry.trim()).filter(Boolean)) {
    const [id, names] = part.includes("=") ? part.split("=") : ["*", part];
    out[(id ?? "*").trim()] = (names ?? "").split("+").map((name) => name.trim()).filter(Boolean);
  }
  return out;
}

const generateTable = defineCommand({
  meta: { name: "table", description: "GET list operation → table in its own feature folder: columns, filters, row actions and the features you choose" },
  args: {
    ...common,
    ...dryRun,
    from: { type: "string", description: "OpenAPI file (.json/.yaml) or URL" },
    operation: { type: "string", description: "operationId(s) of GET list endpoints, comma-separated" },
    api: { type: "string", description: "Named API from ftg.config.ts (default: the default API)" },
    feature: { type: "string", description: "Feature folder per operation: listUsers=users-list (default: the operationId in kebab-case)" },
    features: { type: "string", description: `Table features, joined with +: ${tableFeatureMetas.map((meta) => meta.name).join(", ")}. One list for all (search+filters+pagination), or per operation: listUsers=search+pagination. Default: what the endpoint supports` },
    "on-conflict": { type: "string", description: "For files edited by hand: keep, replace or new (write beside as .new)" },
    "install-shadcn": { type: "boolean", description: "Run the shadcn CLI without asking to add the components tables draw with, when some are missing" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      async () => {
        if (!args.from) throw missingFlag("from", "the OpenAPI file to generate from. Or run `ftg create` to be guided.");
        if (!args.operation) throw missingFlag("operation", "the operationId(s) of the list endpoints. Or run `ftg create` to pick from a list.");
        const policy = args["on-conflict"];
        if (policy && !["keep", "replace", "new"].includes(policy)) {
          throw new CliError({ code: "BAD_FLAG", message: `--on-conflict must be keep, replace or new, got "${policy}".`, fix: "Use one of the three values." });
        }
        return runGenerate({
          cwd: cwdOf(args),
          from: normalizeTypedPath(args.from),
          operations: [],
          tables: args.operation.split(",").map((id) => id.trim()).filter(Boolean),
          api: args.api,
          features: parsePairs(args.feature),
          tableFeatures: parseFeatureLists(args.features),
          onConflict: policy as ConflictPolicy | undefined,
          installShadcn: args["install-shadcn"],
          dryRun: args["dry-run"],
        });
      },
      (result) => {
        printFiles(result);
        console.log("");
        printProblems(result.warnings as Problem[], styleText("yellow", "!"));
        const validation = result.validate as { ok: boolean; errors: Problem[]; warnings: Problem[] } | undefined;
        if (validation) {
          printProblems(validation.errors, styleText("red", "✖"));
          printProblems(validation.warnings, styleText("yellow", "!"));
          console.log(validation.ok ? styleText("green", "✔ ftg validate passed") : styleText("red", "✖ ftg validate failed"));
        } else if (result.dryRun) console.log("Dry run: nothing was written.");
      },
    ),
});

const notYet = (name: string, when: string) =>
  defineCommand({
    meta: { name, description: `Not available yet (${when})` },
    args: common,
    run: ({ args }) =>
      runCommand(
        args.json,
        async () => {
          throw new CliError({ code: "NOT_AVAILABLE", message: `\`ftg generate ${name}\` is not available yet (${when}).`, fix: "Use `ftg generate form` for POST, PUT and PATCH endpoints." });
        },
        () => undefined,
      ),
  });

const generate = defineCommand({
  meta: { name: "generate", description: "Generate schemas from an OpenAPI spec" },
  subCommands: { form: generateForm, table: generateTable, model: notYet("model", "use `generate form` or `generate table`, which also write the model") },
});

const skill = defineCommand({
  meta: { name: "skill", description: "Install or update the skill that teaches an AI assistant how to work with ftg in this project" },
  args: {
    ...common,
    ...dryRun,
    dir: { type: "string", description: "Folder that holds skill folders (default: .claude/skills). The skill goes into <dir>/ftg" },
    agents: { type: "boolean", description: "Also add a short pointer to the skill in AGENTS.md, for assistants that read that file" },
    "on-conflict": { type: "string", description: "For skill files edited by hand: keep, replace or new (write beside as .new)" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      async () => {
        const policy = args["on-conflict"];
        if (policy && !["keep", "replace", "new"].includes(policy)) {
          throw new CliError({ code: "BAD_FLAG", message: `--on-conflict must be keep, replace or new, got "${policy}".`, fix: "Use one of the three values." });
        }
        return runSkill({ cwd: cwdOf(args), dir: args.dir ? normalizeTypedPath(args.dir) : undefined, agents: args.agents, onConflict: policy as ConflictPolicy | undefined, dryRun: args["dry-run"] });
      },
      (result) => {
        console.log(styleText("bold", `The ftg skill (ftg ${result.version as string}) ${result.dryRun ? "would be" : "is"} in ${result.dir as string}`));
        printFiles(result);
        if (!result.dryRun) console.log("\nCommit these files with the project, so everyone's assistant has them.");
      },
    ),
});

const validate = defineCommand({
  meta: { name: "validate", description: "Check every model and form under the ftg root. Exit code 1 when something is wrong" },
  args: common,
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runValidate({ cwd: cwdOf(args) }),
      (result) => {
        printProblems(result.errors as Problem[], styleText("red", "✖"));
        printProblems(result.warnings as Problem[], styleText("yellow", "!"));
        const checked = result.checked as { entities: number; models: number; operations: number; forms: number; tables: number; access: number };
        const summary = `${checked.models} models, ${checked.operations} api definitions, ${checked.forms} forms, ${checked.tables} tables${checked.access > 0 ? `, ${checked.access} access files` : ""}`;
        console.log(result.ok ? styleText("green", `✔ ftg validate passed (${summary})`) : styleText("red", `✖ ftg validate failed: ${(result.errors as Problem[]).length} errors (${summary})`));
      },
    ),
});

const create = defineCommand({
  meta: { name: "create", description: "Guided form generation: pick a spec, endpoints and layouts. Runs `ftg generate form` for you" },
  args: { ...common, ...dryRun },
  run: async ({ args }) => {
    if (!isInteractive(args.json)) {
      // No terminal to ask in: point at the flag-based command instead of hanging.
      await runCommand(
        args.json,
        async () => {
          throw new CliError({
            code: "NOT_INTERACTIVE",
            message: "`ftg create` asks questions and needs a terminal.",
            fix: "Use the flag-based command: ftg generate form --from <spec> --operation <operationId> [--layout <preset>] [--on-conflict keep|replace|new]",
          });
        },
        () => undefined,
      );
    }
    try {
      process.exit(await runCreate({ cwd: cwdOf(args), dryRun: args["dry-run"] }));
    } catch (error) {
      if (error instanceof CliError) {
        p.log.error(`${error.problem.message}${error.problem.fix ? `\nFix: ${error.problem.fix}` : ""}`);
        p.outro("Stopped.");
        process.exit(error.exitCode);
      }
      throw error;
    }
  },
});

const preview = defineCommand({
  meta: { name: "preview", description: "Open a generated form or table (or, with --inputs, every input type) in the browser with your components and theme, against a stand-in backend" },
  args: {
    ...common,
    feature: { type: "positional", required: false, description: "Feature folder of the form or table, for example create-user or list-users" },
    port: { type: "string", description: "Port to try first (default: 4400)" },
    open: { type: "boolean", default: true, description: "Open the browser. Use --no-open to only print the URL" },
    inputs: { type: "boolean", default: false, description: "Show every input type on one page, live, in place of one form or table" },
  },
  run: async ({ args }) => {
    const cwd = cwdOf(args);
    // Runs until stopped, so it prints its result itself instead of going through runCommand's exit.
    const fail = (error: unknown): never => {
      if (!(error instanceof CliError)) throw error;
      if (args.json) process.stdout.write(`${JSON.stringify({ ok: false, errors: [error.problem] }, null, 2)}\n`);
      else process.stderr.write(`\n✖ ${error.problem.message}\n${error.problem.fix ? `  Fix: ${error.problem.fix}\n` : ""}`);
      process.exit(error.exitCode);
    };
    try {
      const projectRoot = findProjectRoot(cwd);
      const port = args.port ? Number(args.port) : undefined;
      if (args.port && !Number.isInteger(port)) throw new CliError({ code: "BAD_FLAG", message: `--port must be a number, got "${args.port}".`, fix: "Use a port such as 4400." });
      const stopOnSignal = (handle: { close: () => Promise<void> }) => {
        const stop = () => void handle.close().finally(() => process.exit(EXIT.ok));
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
      };
      /** The gallery of input types: asked for with --inputs, or picked from the list. */
      const gallery = async () => {
        const { handle, widgets, projectWidgets } = await openGallery({ cwd: projectRoot, port, quiet: args.json });
        const canOpen = args.open && previewAvailability(projectRoot).browser;
        if (args.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, command: "preview", url: handle.url, kind: "inputs", widgets, projectWidgets, stylesheet: handle.css ?? null, tailwind: handle.tailwind, warnings: handle.tailwind === "none" ? [{ code: "PREVIEW_UNSTYLED", ...TAILWIND_MISSING }] : [], opened: canOpen }, null, 2)}\n`);
        } else {
          console.log(`\n${styleText("bold", "ftg preview · input types")}\n  ${styleText("cyan", handle.url)}\n`);
          console.log(handle.css ? `  Styles: ${handle.css}` : "  No global stylesheet was found; the page uses plain Tailwind without your theme.");
          if (handle.tailwind === "none") console.log(`  ${styleText("yellow", TAILWIND_MISSING.message)}\n  Fix: ${TAILWIND_MISSING.fix}`);
          console.log(`  ${widgets.length} input types, drawn with your components. Type into them to see what each would send.`);
          if (projectWidgets.length > 0) console.log(`  Your own widgets (${projectWidgets.join(", ")}) need your app: render <FtgGallery /> inside your <FtgProvider> to see them too.`);
          console.log("  Press Ctrl+C to stop.\n");
        }
        if (canOpen) openBrowser(handle.url);
        stopOnSignal(handle);
      };
      if (args.inputs) {
        if (args.feature) throw new CliError({ code: "BAD_FLAG", message: `--inputs shows every input type; it cannot be combined with a feature ("${args.feature}").`, fix: "Use one of the two: `ftg preview --inputs` or `ftg preview <feature>`." });
        return await gallery();
      }
      let feature = args.feature;
      if (!feature) {
        const available = listPreviewable(await loadConfig(projectRoot));
        if (!isInteractive(args.json)) {
          throw available.length === 0
            ? new CliError({ code: "NOTHING_TO_PREVIEW", message: "This project has no generated forms or tables yet.", fix: "Generate one first: `ftg create`. To see every input type instead: `ftg preview --inputs`." })
            : missingFlag("feature", `which form or table to preview. Available: ${available.map((entry) => entry.feature).join(", ")}. Pass it as the first argument: ftg preview <feature>. For every input type on one page: ftg preview --inputs.`);
        }
        const ALL_INPUTS = "\u0000inputs";
        const picked = await p.select({
          message: "Which one?",
          options: [...available.map((entry) => ({ value: entry.feature, label: entry.feature, hint: `${entry.kind} · ${entry.operation}` })), { value: ALL_INPUTS, label: "All input types", hint: "a page with every input, live" }],
        });
        if (p.isCancel(picked)) process.exit(EXIT.ok);
        if (picked === ALL_INPUTS) return await gallery();
        feature = picked as string;
      }
      const { handle, target } = await openPreview({ cwd: projectRoot, feature, port, quiet: args.json });
      const canOpen = args.open && previewAvailability(projectRoot).browser;
      if (args.json) {
        process.stdout.write(`${JSON.stringify({ ok: true, command: "preview", url: handle.url, feature: target.feature, kind: target.kind, operation: target.operation, file: target.file, stylesheet: handle.css ?? null, tailwind: handle.tailwind, warnings: handle.tailwind === "none" ? [{ code: "PREVIEW_UNSTYLED", ...TAILWIND_MISSING }] : [], opened: canOpen }, null, 2)}\n`);
      } else {
        console.log(`\n${styleText("bold", `ftg preview · ${target.feature}`)}\n  ${styleText("cyan", handle.url)}\n`);
        console.log(handle.css ? `  Styles: ${handle.css}` : "  No global stylesheet was found; the page uses plain Tailwind without your theme.");
        if (handle.tailwind === "none") console.log(`  ${styleText("yellow", TAILWIND_MISSING.message)}\n  Fix: ${TAILWIND_MISSING.fix}`);
        console.log(`  Editing ${target.file} updates the page. The backend is a stand-in: nothing is sent anywhere.`);
        console.log("  Press Ctrl+C to stop.\n");
      }
      if (canOpen) openBrowser(handle.url);
      stopOnSignal(handle);
    } catch (error) {
      fail(error);
    }
  },
});

const list = (value: string | undefined) => (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);

function printAccess(result: CommandResult) {
  printFiles(result);
  const rules = result.rules as string[];
  console.log(`\n${styleText("bold", `${result.entity as string}`)}${rules.length === 0 ? "  open to everyone (no rules)" : ""}`);
  for (const rule of rules) console.log(`  ${rule}`);
  console.log("");
  printProblems(result.warnings as Problem[], styleText("yellow", "!"));
  const keys = result.keys as string[];
  if (keys.length > 0) console.log(`Permission keys your backend must grant: ${keys.join(", ")}`);
  const wiring = (result.wiring ?? []) as string[];
  if (wiring.length > 0) console.log(`\n${styleText("bold", "Wire it once, where <FtgProvider> is")}\n${wiring.map((line) => `  ${line}`).join("\n")}`);
  if (result.dryRun) console.log("\nDry run: nothing was written.");
}

const accessSet = defineCommand({
  meta: { name: "set", description: "Limit an entity: who sees it, its fields, endpoints, row actions. Run it with nothing named to be asked" },
  args: {
    ...common,
    ...dryRun,
    entity: { type: "positional", required: false, description: "Entity (model) name, for example invoice" },
    view: { type: "string", description: "Permission needed to see: the whole entity, or the fields named by --field" },
    field: { type: "string", description: "Field name(s), comma-separated. Use with --view, --edit, --create, --record-scoped. {field} in a key becomes the field name" },
    edit: { type: "string", description: "Permission needed to change the fields named by --field (without it they are read-only and not sent)" },
    create: { type: "string", description: "Permission needed to set the fields on a create form (default: the same as --edit)" },
    "record-scoped": { type: "boolean", description: "Each record decides too: capabilities.fields.<name>.view / .update on the row" },
    operation: { type: "string", description: "operationId(s), comma-separated. Use with --require. {operation} in the key becomes the id" },
    action: { type: "string", description: "Row action id(s) or table tool name(s) such as delete or export. Use with --require. {action} in the key becomes the name" },
    require: { type: "string", description: "Permission needed for --operation / --action. Join keys with + (all) or | (any)" },
    "record-action": { type: "string", description: "The row must allow the action too: capabilities.<name> must be true on the row" },
    section: { type: "string", description: "Form section id(s), comma-separated, or <operationId>:<sectionId> for one form. Use with --view: needed to see the section" },
    slot: { type: "string", description: "Named part(s) of a table, such as the row details a row-expand feature names. Use with --view" },
    public: { type: "string", description: "For strict mode: operationId(s) and action name(s) open to everyone who can see the entity, or * for all of them" },
  },
  run: async ({ args }) => {
    const named = Boolean(args.view || args.field || args.edit || args.create || args["record-scoped"] || args.operation || args.action || args.require || args["record-action"] || args.section || args.slot || args.public);
    if (!named && isInteractive(args.json)) {
      try {
        process.exit(await runAccessWizard({ cwd: cwdOf(args), entity: args.entity, dryRun: args["dry-run"] }));
      } catch (error) {
        if (error instanceof CliError) {
          p.log.error(`${error.problem.message}${error.problem.fix ? `\nFix: ${error.problem.fix}` : ""}`);
          p.outro("Stopped.");
          process.exit(error.exitCode);
        }
        throw error;
      }
    }
    await runCommand(
      args.json,
      async () => {
        if (!args.entity) throw new CliError({ code: "MISSING_ARGUMENT", message: "Which entity to limit was not said.", fix: "Pass it as the first argument: ftg access set <entity>. `ftg access list` shows the names. Or run the command in a terminal to be asked." });
        const changes: AccessChange[] = [];
        const fields = list(args.field);
        const sections = list(args.section);
        const slots = list(args.slot);
        if ((sections.length > 0 || slots.length > 0) && !args.view) throw missingFlag("view", "the permission key needed to see what --section / --slot name.");
        if (sections.length > 0) changes.push({ target: "sections", ids: sections, view: args.view as string });
        if (slots.length > 0) changes.push({ target: "slots", ids: slots, view: args.view as string });
        if (list(args.public).length > 0) changes.push({ target: "public", names: list(args.public) });
        if (fields.length > 0) changes.push({ target: "fields", names: fields, view: args.view, edit: args.edit, create: args.create, recordScoped: args["record-scoped"] ? true : undefined });
        else if (sections.length > 0 || slots.length > 0) {
          // --view was for the sections or slots named, not for the whole entity.
        } else {
          for (const flag of ["edit", "create", "record-scoped"] as const) {
            if (args[flag]) throw missingFlag("field", `--${flag} is about fields, so it needs to know which ones.`);
          }
          if (args.view) changes.push({ target: "entity", view: args.view });
        }
        const operations = list(args.operation);
        const actions = list(args.action);
        if ((operations.length > 0 || actions.length > 0) && !args.require) throw missingFlag("require", "the permission key --operation / --action need.");
        if (args.require && operations.length === 0 && actions.length === 0) throw missingFlag("operation", "--require needs --operation <ids> or --action <names> to apply to.");
        if (args["record-action"] && actions.length === 0) throw missingFlag("action", "--record-action needs --action <names>.");
        if (operations.length > 0) changes.push({ target: "operations", ids: operations, require: args.require as string });
        if (actions.length > 0) changes.push({ target: "actions", ids: actions, require: args.require as string, recordAction: args["record-action"] });
        return runAccessSet({ cwd: cwdOf(args), entity: args.entity, changes, dryRun: args["dry-run"] });
      },
      printAccess,
    );
  },
});

const accessRemove = defineCommand({
  meta: { name: "remove", description: "Lift limits of an entity. With nothing left, its access file is removed" },
  args: {
    ...common,
    ...dryRun,
    entity: { type: "positional", required: false, description: "Entity (model) name" },
    view: { type: "boolean", description: "Lift the limit on seeing the entity" },
    field: { type: "string", description: "Field name(s) to open again, comma-separated" },
    operation: { type: "string", description: "operationId(s) to open again" },
    action: { type: "string", description: "Row action(s) or table tool(s) to open again" },
    section: { type: "string", description: "Form section id(s) to open again" },
    slot: { type: "string", description: "Named part(s) of a table to open again" },
    public: { type: "string", description: "Name(s) no longer declared public, or * for all" },
    all: { type: "boolean", description: "Lift every limit of the entity" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      async () => {
        if (!args.entity) throw new CliError({ code: "MISSING_ARGUMENT", message: "Which entity to open again was not said.", fix: "Pass it as the first argument: ftg access remove <entity>. `ftg access list` shows the names." });
        return runAccessRemove({
          cwd: cwdOf(args),
          entity: args.entity,
          remove: { view: args.view, fields: list(args.field), operations: list(args.operation), actions: list(args.action), sections: list(args.section), slots: list(args.slot), public: list(args.public), all: args.all },
          dryRun: args["dry-run"],
        });
      },
      printAccess,
    ),
});

const accessList = defineCommand({
  meta: { name: "list", description: "Show what is limited, per entity, and every permission key in use" },
  args: { ...common, entity: { type: "positional", required: false, description: "Only this entity" } },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runAccessList({ cwd: cwdOf(args), entity: args.entity }),
      (result) => {
        const entities = result.entities as { entity: string; file: string; limited: boolean; problem?: string; rules: string[] }[];
        if (entities.length === 0) console.log("No generated entities yet. Run `ftg create` first.");
        for (const entry of entities) {
          console.log(`\n${styleText("bold", entry.entity)}  ${entry.problem ? styleText("red", `${entry.file} ${entry.problem}`) : entry.limited ? styleText("dim", entry.file) : "open to everyone (no rules)"}`);
          for (const rule of entry.rules) console.log(`  ${rule}`);
        }
        const keys = result.keys as string[];
        if (keys.length > 0) console.log(`\n${styleText("bold", "Permission keys in use")}\n${keys.map((key) => `  ${key}`).join("\n")}`);
        console.log("");
      },
    ),
});

const accessSync = defineCommand({
  meta: { name: "sync", description: "Rewrite the access index after access files were added, moved or deleted by hand" },
  args: { ...common, ...dryRun },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runAccessSync({ cwd: cwdOf(args), dryRun: args["dry-run"] }),
      (result) => {
        printFiles(result);
        printProblems(result.warnings as Problem[], styleText("yellow", "!"));
        const entities = result.entities as string[];
        console.log(`\n${result.index as string} lists ${entities.length === 0 ? "no entities" : entities.join(", ")}.`);
      },
    ),
});

const accessInventory = defineCommand({
  meta: { name: "inventory", description: "List every place a permission can apply (forms, tables, sections, fields, actions) with what it needs today, and what nothing has been said about" },
  args: { ...common, entity: { type: "positional", required: false, description: "Only this entity" } },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runAccessInventory({ cwd: cwdOf(args), entity: args.entity }),
      (result) => {
        const surfaces = result.surfaces as { entity: string; kind: string; name: string; requirement: string | null; status: string }[];
        if (surfaces.length === 0) console.log("No generated entities yet. Run `ftg create` first.");
        let entity = "";
        for (const surface of surfaces) {
          if (surface.entity !== entity) console.log(`\n${styleText("bold", (entity = surface.entity))}`);
          const state = surface.status === "limited" ? (surface.requirement as string) : surface.status === "open" ? styleText("yellow", "open to everyone") : surface.status === "public" ? "public" : styleText("dim", "as the entity");
          console.log(`  ${surface.kind.padEnd(8)} ${surface.name.padEnd(32)} ${state}`);
        }
        const summary = result.summary as Record<string, number>;
        console.log(`\n${summary.total} places: ${summary.limited} limited, ${summary.inherited} as their entity, ${summary.public} public, ${summary.open} open to everyone.`);
        const undeclared = result.undeclared as { entity: string; name: string }[];
        if (undeclared.length > 0) console.log(`${result.strict ? styleText("red", "Strict mode is on:") : "In strict mode"} ${undeclared.length} form(s), table(s) or action(s) would need a rule or to be declared public: ${undeclared.map((entry) => `${entry.entity}.${entry.name}`).join(", ")}.`);
        console.log("");
      },
    ),
});

const access = defineCommand({
  meta: { name: "access", description: "Permissions: limit who sees and changes an entity's fields, table cells, endpoints and actions" },
  subCommands: { set: accessSet, remove: accessRemove, list: accessList, inventory: accessInventory, sync: accessSync },
});

const doctor = defineCommand({
  meta: { name: "doctor", description: "Check that everything ftg needs is installed and wired, and that what was generated is up to date. Exit code 1 when something does not work" },
  args: common,
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runDoctor({ cwd: cwdOf(args) }),
      (result) => {
        const marks = { ok: styleText("green", "✔"), warn: styleText("yellow", "!"), fail: styleText("red", "✖") };
        for (const check of result.checks as { status: "ok" | "warn" | "fail"; message: string; fix?: string }[]) {
          console.log(`${marks[check.status]} ${check.message}`);
          if (check.fix && check.status !== "ok") console.log(`  Fix: ${check.fix}`);
        }
        const summary = result.summary as { ok: number; warn: number; fail: number };
        console.log(`\n${summary.fail > 0 ? styleText("red", `${summary.fail} to fix`) : styleText("green", "Nothing to fix")}, ${summary.warn} to look at, ${summary.ok} fine.`);
      },
    ),
});

const apiDiff = defineCommand({
  meta: { name: "diff", description: "What changed in the API since the forms and tables were generated: the spec now against the contracts on disk. Nothing is written" },
  args: {
    ...common,
    entity: { type: "positional", required: false, description: "Only this entity (its folder name)" },
    from: { type: "string", description: "Compare with this spec (path or URL) in place of the one each entity was generated from" },
    "exit-code": { type: "boolean", description: "Exit with code 1 when anything changed, for a CI check" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runApiDiff({ cwd: cwdOf(args), entity: args.entity, from: args.from, exitCode: args["exit-code"] }),
      (result) => {
        const changes = result.changes as { entity: string; operation?: string; where: string; message: string; breaking: boolean }[];
        if (changes.length === 0) {
          console.log(styleText("green", "✔ The spec and what was generated from it agree."));
          return;
        }
        let heading = "";
        for (const change of changes) {
          const next = `${change.entity}${change.operation ? ` · ${change.operation} (${change.where})` : " · its fields"}`;
          if (next !== heading) console.log(`\n${styleText("bold", (heading = next))}`);
          console.log(`  ${change.breaking ? styleText("red", "✖") : styleText("dim", "·")} ${change.message}`);
        }
        const summary = result.summary as { total: number; breaking: number };
        console.log(`\n${summary.total} change(s), ${summary.breaking} of them break what is generated today (✖). Generate again to follow the spec: ftg generate form|table --from <spec> --operation <ids>.`);
      },
    ),
});

const api = defineCommand({
  meta: { name: "api", description: "The API a project was generated from: what changed in it since" },
  subCommands: { diff: apiDiff },
});

// ---- templates

/** `a=1,b=x,y,c=2` → ["a=1", "b=x,y", "c=2"]: a piece without `=` continues the list before it. */
function splitParams(value: string | undefined): string[] {
  const out: string[] = [];
  for (const piece of (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean)) {
    if (piece.includes("=") || out.length === 0) out.push(piece);
    else out[out.length - 1] = `${out[out.length - 1] as string},${piece}`;
  }
  return out;
}

const namesOf = (value: string | undefined) => (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);

/** Asks for a parameter the command line did not give. Only in a terminal. */
const askParam = async (question: ParamQuestion): Promise<ParamValue | undefined> => {
  const what = `${question.feature}: which ${question.def.kind === "value" ? "value" : question.def.kind === "fields" ? "fields" : "field"} is "${question.param}"${question.def.description ? ` (${question.def.description})` : ""}?`;
  if (question.def.kind === "fields") {
    if (question.candidates.length === 0) return undefined;
    const picked = await p.multiselect({ message: what, options: question.candidates.map((name) => ({ value: name, label: name })), required: !question.def.optional });
    return p.isCancel(picked) ? undefined : (picked as string[]);
  }
  if (question.candidates.length > 0) {
    const picked = await p.select({ message: what, options: question.candidates.map((name) => ({ value: name, label: name })) });
    if (p.isCancel(picked)) return undefined;
    return question.def.kind === "value" && question.def.type === "number" ? Number(picked) : (picked as string);
  }
  if (question.def.kind !== "value") return undefined;
  if (question.def.type === "boolean") {
    const yes = await p.confirm({ message: what });
    return p.isCancel(yes) ? undefined : yes;
  }
  const typed = await p.text({ message: what });
  if (p.isCancel(typed)) return undefined;
  return question.def.type === "number" ? Number(typed) : typed;
};

function printChanges(changes: string[], indent = "    ") {
  if (changes.length === 0) console.log(`${indent}draws the same as before`);
  for (const change of changes) console.log(`${indent}${change}`);
}

function printLeftOut(leftOut: { what: string; name: string; reason: string }[] | undefined, indent = "    ") {
  for (const entry of leftOut ?? []) console.log(`${indent}${styleText("dim", `not here: ${entry.what} "${entry.name}" (${entry.reason})`)}`);
}

const templateList = defineCommand({
  meta: { name: "list", description: "Every template with its versions and parameters, and the forms and tables that use it" },
  args: common,
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runTemplateList({ cwd: cwdOf(args) }),
      (result) => {
        const templates = result.templates as { name: string; kind: string; file: string; description?: string; versions: number[]; latest: number; params: Record<string, { kind: string; type?: string | string[]; optional?: boolean }>; usages: { feature: string; version: number; outdated: boolean; overrides: string[] }[]; unusedVersions: number[] }[];
        printProblems(result.errors as Problem[], styleText("red", "✖"));
        if (templates.length === 0) console.log("No templates yet. Make one from screens that look alike: ftg template extract <feature> <feature> --name <name>");
        for (const template of templates) {
          console.log(`\n${styleText("bold", template.name)}  ${template.kind}, version${template.versions.length > 1 ? "s" : ""} ${template.versions.join(", ")}  ${styleText("dim", template.file)}`);
          if (template.description) console.log(`  ${template.description}`);
          const params = Object.entries(template.params);
          if (params.length > 0) console.log(`  asks for: ${params.map(([name, def]) => `${name}${def.optional ? "?" : ""} (${def.kind}${def.type ? `: ${[def.type].flat().join(" or ")}` : ""})`).join(", ")}`);
          for (const usage of template.usages) {
            console.log(`  ${usage.outdated ? styleText("yellow", "!") : styleText("green", "✔")} ${usage.feature}  on version ${String(usage.version)}${usage.outdated ? `, newest is ${String(template.latest)}` : ""}${usage.overrides.length > 0 ? `, overrides ${usage.overrides.join(", ")}` : ""}`);
          }
          if (template.usages.length === 0) console.log(`  ${styleText("yellow", "!")} not used by any ${template.kind}`);
          if (template.unusedVersions.length > 0) console.log(`  ${styleText("dim", `version ${template.unusedVersions.join(", ")}: no screen is on it any more, its block can be deleted`)}`);
        }
        const plain = result.plain as { forms: string[]; tables: string[] };
        console.log(`\nNot arranged by a template: ${String(plain.forms.length)} form(s), ${String(plain.tables.length)} table(s).`);
      },
    ),
});

const templateExtract = defineCommand({
  meta: { name: "extract", description: "Make a template from forms (or tables) that look alike: what they share becomes the template, the fields they share become its parameters. The screens are not changed" },
  args: {
    ...common,
    ...dryRun,
    feature: { type: "positional", required: false, description: "Features to compare, all forms or all tables: create-post update-post (or --features a,b)" },
    features: { type: "string", description: "The same, comma-separated" },
    name: { type: "string", description: "Name of the template, kebab-case: crud-list" },
    params: { type: "string", description: "Fields that become parameters, comma-separated. Default: the fields every screen has" },
    description: { type: "string", description: "One line on what the template is for" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runTemplateExtract({ cwd: cwdOf(args), features: [...new Set([...((args._ as string[] | undefined) ?? []), ...namesOf(args.features)])], name: args.name, params: args.params ? namesOf(args.params) : undefined, description: args.description, dryRun: args["dry-run"] }),
      (result) => {
        printFiles(result);
        const template = result.template as { versions: Record<number, { params?: Record<string, { kind: string; type?: string }> }> };
        const params = Object.entries(template.versions[1]?.params ?? {});
        console.log(`\n${styleText("bold", result.name as string)}: a ${result.kind as string} template with ${params.length === 0 ? "no parameters" : `${String(params.length)} parameter(s): ${params.map(([name, def]) => `${name} (${def.kind}${def.type ? `: ${def.type}` : ""})`).join(", ")}`}.`);
        for (const note of result.notes as string[]) console.log(`${styleText("yellow", "!")} ${note}`);
        console.log("\nPut it on the screens it came from:");
        for (const usage of result.usages as { command: string }[]) console.log(`  ${usage.command}`);
        if (result.dryRun) console.log("\nDry run: nothing was written.");
      },
    ),
});

const templateApply = defineCommand({
  meta: { name: "apply", description: "Put a template on forms or tables: each file keeps its own fields and names the template, a version and its parameters" },
  args: {
    ...common,
    ...dryRun,
    name: { type: "positional", required: false, description: "Template name" },
    feature: { type: "string", description: "Feature(s) to put it on, comma-separated" },
    param: { type: "string", description: "Parameters: title=name,status=state. For one feature only: create-post:title=name. A list of fields: amounts=net,tax" },
    version: { type: "string", description: "Version of the template (default: the newest)" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => {
        if (!args.name) throw missingFlag("name", "which template (ftg template list shows them), as the first word after apply");
        return runTemplateApply({ cwd: cwdOf(args), name: args.name, features: namesOf(args.feature), params: splitParams(args.param), version: args.version ? Number(args.version) : undefined, dryRun: args["dry-run"], ask: isInteractive(args.json) ? askParam : undefined });
      },
      (result) => {
        printProblems(result.errors as Problem[], styleText("red", "✖"));
        printProblems(result.warnings as Problem[], styleText("yellow", "!"));
        for (const screen of (result.screens ?? []) as { feature: string; params: Record<string, unknown>; matchedByName: string[]; changes: string[]; leftOut: { what: string; name: string; reason: string }[] }[]) {
          console.log(`\n${styleText("bold", screen.feature)}  ${Object.entries(screen.params).map(([name, value]) => `${name}=${String(value)}`).join(" ")}`);
          printChanges(screen.changes);
          printLeftOut(screen.leftOut);
        }
        printFiles(result);
        if (!result.ok) console.log("\nNothing was written.");
        else if (result.dryRun) console.log("\nDry run: nothing was written.");
      },
    ),
});

const templateUpgrade = defineCommand({
  meta: { name: "upgrade", description: "Move the screens of a template to its newest version, showing what changes on each one first (--dry-run only shows)" },
  args: {
    ...common,
    ...dryRun,
    name: { type: "positional", required: false, description: "Template name" },
    feature: { type: "string", description: "Only these feature(s), comma-separated (default: every screen on the template)" },
    to: { type: "string", description: "Version to move to (default: the newest)" },
    param: { type: "string", description: "Parameters the new version asks for: title=name, or create-post:title=name for one feature" },
  },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => {
        if (!args.name) throw missingFlag("name", "which template (ftg template list shows them), as the first word after upgrade");
        return runTemplateUpgrade({ cwd: cwdOf(args), name: args.name, features: namesOf(args.feature), to: args.to ? Number(args.to) : undefined, params: splitParams(args.param), dryRun: args["dry-run"], ask: isInteractive(args.json) ? askParam : undefined });
      },
      (result) => {
        if (result.changes) console.log(`Version ${String(result.to)}: ${result.changes as string}`);
        const usages = result.usages as { feature: string; from: number; to: number; status: string; changes: string[]; leftOut?: { what: string; name: string; reason: string }[]; problems?: Problem[] }[];
        if (usages.length === 0) console.log("No form or table uses this template.");
        for (const usage of usages) {
          const mark = usage.status === "blocked" ? styleText("red", "✖") : usage.status === "current" ? styleText("dim", "·") : styleText("green", "✔");
          console.log(`\n${mark} ${styleText("bold", usage.feature)}  ${usage.status === "current" ? `already on version ${String(usage.to)}` : `version ${String(usage.from)} → ${String(usage.to)}${usage.status === "blocked" ? ": does not fit, left on its version" : ""}`}`);
          printProblems(usage.problems, "   ");
          if (usage.status !== "current") printChanges(usage.changes);
          printLeftOut(usage.leftOut);
        }
        const unused = result.unusedVersions as number[];
        if (unused.length > 0 && !result.dryRun) console.log(`\nNo screen is on version ${unused.join(", ")} any more: its block can be deleted from the template file.`);
        if (result.dryRun) console.log("\nDry run: nothing was written.");
      },
    ),
});

const templateDetach = defineCommand({
  meta: { name: "detach", description: "Take a form or table off its template: the file becomes a schema of its own that draws exactly what it drew" },
  args: { ...common, ...dryRun, feature: { type: "string", description: "Feature(s), comma-separated" } },
  run: ({ args }) =>
    runCommand(
      args.json,
      () => runTemplateDetach({ cwd: cwdOf(args), features: namesOf(args.feature), dryRun: args["dry-run"] }),
      (result) => {
        for (const screen of result.screens as { feature: string; status: string; template?: string }[]) {
          console.log(screen.status === "plain" ? `${styleText("dim", "·")} ${screen.feature} is not on a template` : `${styleText("green", "✔")} ${screen.feature} is off "${screen.template as string}"`);
        }
        printFiles(result);
        if (result.dryRun) console.log("\nDry run: nothing was written.");
      },
    ),
});

const template = defineCommand({
  meta: { name: "template", description: "Templates: one arrangement for many forms or tables. Make one from screens that look alike, put it on others, move them when it changes" },
  subCommands: { list: templateList, extract: templateExtract, apply: templateApply, upgrade: templateUpgrade, detach: templateDetach },
});

const main = defineCommand({
  meta: { name: "ftg", version: FTG_VERSION, description: "Schema-driven forms from your OpenAPI spec" },
  subCommands: { init, create, generate, validate, preview, access, template, skill, doctor, api },
});

void runMain(main);
