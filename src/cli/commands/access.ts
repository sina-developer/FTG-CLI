import * as p from "@clack/prompts";
import { describeAccess, discoverEntities, equivalentAccessCommand, requirementProblem, runAccessSet, type AccessChange, type EntityInfo } from "../actions/access";
import { findProjectRoot, loadConfig } from "../project/config";
import { CliError, EXIT, type Problem } from "../util/output";
import { tree } from "../write";

function answered<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel("Nothing was written.");
    process.exit(EXIT.ok);
  }
  return value as Exclude<T, symbol>;
}

/** Asks for a permission key, with a suggestion that Enter accepts. */
async function askKey(message: string, suggested: string, vars: Record<string, string>): Promise<string> {
  const value = answered(
    await p.text({
      message,
      placeholder: suggested,
      defaultValue: suggested,
      validate: (text) => (text ? requirementProblem(text, vars) : undefined),
    }),
  );
  return value || suggested;
}

const PLACEHOLDER_NOTE = "Join keys with + (all needed) or | (any is enough).";

async function askFields(info: EntityInfo): Promise<AccessChange | undefined> {
  const entity = info.entity;
  const names = answered(
    await p.multiselect<string>({
      message: "Which fields? They are form inputs and table columns at once.",
      options: info.fields.map((name) => ({ value: name, label: name, hint: info.access?.fields?.[name] ? "already limited" : undefined })),
      required: true,
    }),
  );
  const many = names.length > 1;
  const vars = { entity, field: names[0] as string };
  const suggest = (verb: string) => (many ? `${entity}.{field}.${verb}` : `${entity}.${names[0]}.${verb}`);
  const tail = many ? ` {field} becomes each field's name. ${PLACEHOLDER_NOTE}` : ` ${PLACEHOLDER_NOTE}`;

  const see = answered(
    await p.select({
      message: `Who can see ${many ? "them" : `"${names[0]}"`}?`,
      options: [
        { value: "all", label: "Everyone who can see the entity" },
        { value: "key", label: "Only users with a permission", hint: "hidden in forms, column removed from tables" },
      ],
    }),
  );
  const view = see === "key" ? await askKey(`Permission needed to see ${many ? "them" : "it"}.${tail}`, suggest("view"), vars) : undefined;

  const change = answered(
    await p.select({
      message: `Who can change ${many ? "them" : "it"}?`,
      options: [
        { value: "all", label: view ? "Everyone who can see them" : "Everyone" },
        { value: "key", label: "Only users with a permission", hint: "shown read-only to the others, and not sent" },
      ],
    }),
  );
  const edit = change === "key" ? await askKey(`Permission needed to change ${many ? "them" : "it"}.${tail}`, suggest("edit"), vars) : undefined;

  if (!view && !edit) {
    p.log.warn("Everyone can see and change them, so there is nothing to limit.");
    return undefined;
  }
  const recordScoped = answered(await p.confirm({ message: "Does each record decide too? (the API sends per-row capabilities; rows that do not say yes are denied)", initialValue: false }));
  return { target: "fields", names, view, edit, recordScoped: recordScoped || undefined };
}

async function askOperations(info: EntityInfo): Promise<AccessChange> {
  const ids = answered(
    await p.multiselect<string>({
      message: "Which endpoints? A form or table is not drawn for a user who may not use its endpoint.",
      options: info.operations.map((operation) => ({ value: operation.id, label: operation.id, hint: `${operation.kind}${info.access?.operations?.[operation.id] ? " · already limited" : ""}` })),
      required: true,
    }),
  );
  const many = ids.length > 1;
  const require = await askKey(
    `Permission needed.${many ? " {operation} becomes each endpoint's id." : ""} ${PLACEHOLDER_NOTE}`,
    many ? `${info.entity}.{operation}` : `${info.entity}.${ids[0]}`,
    { entity: info.entity, operation: ids[0] as string },
  );
  return { target: "operations", ids, require };
}

async function askActions(info: EntityInfo): Promise<AccessChange> {
  const ids = answered(
    await p.multiselect<string>({
      message: "Which row actions or table tools?",
      options: info.actions.map((action) => ({ value: action.id, label: action.id, hint: `${action.what}${info.access?.actions?.[action.id] ? " · already limited" : ""}` })),
      required: true,
    }),
  );
  const many = ids.length > 1;
  const require = await askKey(
    `Permission needed.${many ? " {action} becomes each one's name." : ""} ${PLACEHOLDER_NOTE}`,
    many ? `${info.entity}.{action}` : `${info.entity}.${ids[0]}`,
    { entity: info.entity, action: ids[0] as string },
  );
  const rowActions = ids.filter((id) => info.actions.find((action) => action.id === id)?.what === "row action");
  // Only a row action can be decided per row; a table tool belongs to the whole table.
  const perRow = rowActions.length === ids.length && answered(await p.confirm({ message: "Does each row decide too? (an approved invoice cannot be deleted, say; the API sends capabilities per row)", initialValue: false }));
  return { target: "actions", ids, require, recordAction: perRow ? "{action}" : undefined };
}

/** `ftg access set` in a terminal with nothing named: asks what to limit, then writes once. */
export async function runAccessWizard(options: { cwd: string; entity?: string; dryRun?: boolean }): Promise<number> {
  p.intro("ftg access · limit who sees and changes what");
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const entities = await discoverEntities(loaded);
  if (entities.length === 0) {
    throw new CliError({ code: "NOTHING_TO_LIMIT", message: "This project has no generated entities yet.", fix: "Generate a form or table first: `ftg create`." });
  }

  const name =
    options.entity ??
    answered(
      await p.select<string>({
        message: "Which entity (model)?",
        options: entities.map((entry) => ({ value: entry.entity, label: entry.entity, hint: entry.access ? `${describeAccess(entry.access).length} rules` : "open to everyone" })),
      }),
    );
  const info = entities.find((entry) => entry.entity === name || entry.folder === name);
  if (!info) throw new CliError({ code: "ENTITY_UNKNOWN", message: `There is no entity "${name}" in this project.`, fix: `Use one of: ${entities.map((entry) => entry.entity).join(", ")}.` });
  if (info.problem) throw new CliError({ code: "ACCESS_UNREADABLE", message: `The access file of "${info.entity}" ${info.problem}.`, fix: "Fix the file, or delete it and set the rules again." });
  if (info.access) p.note(describeAccess(info.access).join("\n"), `Current rules of ${info.entity}`);

  const changes: AccessChange[] = [];
  for (;;) {
    const what = answered(
      await p.select({
        message: changes.length === 0 ? `What do you want to limit on ${info.entity}?` : "Limit something else?",
        options: [
          ...(info.fields.length > 0 ? [{ value: "fields", label: "Fields", hint: "form inputs and table columns" }] : []),
          ...(info.operations.length > 0 ? [{ value: "operations", label: "Endpoints", hint: "who can create, update, delete or list" }] : []),
          ...(info.actions.length > 0 ? [{ value: "actions", label: "Row actions and table tools", hint: info.actions.map((action) => action.id).slice(0, 4).join(", ") }] : []),
          { value: "entity", label: "The whole entity", hint: "who can see it at all" },
          { value: "done", label: changes.length === 0 ? "Nothing, exit" : "Done" },
        ],
      }),
    );
    if (what === "done") break;
    if (what === "fields") {
      const change = await askFields(info);
      if (change) changes.push(change);
    } else if (what === "operations") changes.push(await askOperations(info));
    else if (what === "actions") changes.push(await askActions(info));
    else changes.push({ target: "entity", view: await askKey(`Permission needed to see ${info.entity} at all. ${PLACEHOLDER_NOTE}`, `${info.entity}.view`, { entity: info.entity }) });
  }

  if (changes.length === 0) {
    p.outro("Nothing was changed.");
    return EXIT.ok;
  }

  // Everything is asked before anything is written.
  const preview = await runAccessSet({ cwd: options.cwd, entity: info.entity, changes, dryRun: true });
  p.note((preview.rules as string[]).join("\n"), `Rules of ${info.entity} after this`);
  for (const warning of preview.warnings as Problem[]) p.log.warn(`${warning.message}${warning.fix ? `\nFix: ${warning.fix}` : ""}`);
  const paths = (preview.files as { path: string; action: string }[]).filter((file) => file.action !== "unchanged").map((file) => file.path);
  if (paths.length > 0) p.note(tree(paths), options.dryRun ? "Would write" : "Will write");

  if (options.dryRun) {
    p.outro("Dry run: nothing was written.");
    return EXIT.ok;
  }
  if (!answered(await p.confirm({ message: "Write these rules?", initialValue: true }))) {
    p.outro("Nothing was written.");
    return EXIT.ok;
  }
  const result = await runAccessSet({ cwd: options.cwd, entity: info.entity, changes });
  const keys = result.keys as string[];
  p.note(keys.join("\n"), "Permission keys your backend must grant");
  const wiring = result.wiring as string[];
  if (wiring.length > 0) p.note(wiring.join("\n"), "Wire it once, where <FtgProvider> is");
  p.note(changes.map((change) => equivalentAccessCommand(info.entity, change)).join("\n"), "The same, as commands");
  p.outro("Rules written. Forms and tables of this entity follow them; nothing else needs editing.");
  return EXIT.ok;
}
