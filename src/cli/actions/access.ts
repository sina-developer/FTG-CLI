import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { accessKeys, type AccessDef, type ActionAccess, type FieldAccess, type Requirement } from "../../core/access";
import type { FieldDef } from "../../core/types";
import { PACKAGE_NAME, SCHEMA_FORMAT } from "../../core/version";
import { findProjectRoot, importProjectModule, loadConfig, type LoadedConfig } from "../project/config";
import { findFiles, importSpecifier } from "../project/layout";
import { CliError, type CommandResult, type Problem } from "../util/output";
import { camel, relativePosix } from "../util/paths";
import { printTs, raw } from "../util/print-ts";
import { commit, plan, type PlannedFile } from "../write";
import type { SourceFile } from "./generate";

const requirementSchema: z.ZodType = z.lazy(() =>
  z.union([
    z.strictObject({ key: z.string().min(1) }),
    z.strictObject({ all: z.array(requirementSchema).min(1) }),
    z.strictObject({ any: z.array(requirementSchema).min(1) }),
  ]),
);

/** The shape of an access file. Also used by `ftg validate`. */
export const accessSchema = z.looseObject({
  format: z.number().int().positive(),
  entity: z.string().min(1),
  view: requirementSchema.optional(),
  operations: z.record(z.string(), requirementSchema).optional(),
  fields: z.record(z.string(), z.strictObject({ view: requirementSchema.optional(), edit: requirementSchema.optional(), create: requirementSchema.optional(), recordScoped: z.boolean().optional() })).optional(),
  actions: z.record(z.string(), z.strictObject({ use: requirementSchema, recordAction: z.string().min(1).optional() })).optional(),
  sections: z.record(z.string(), requirementSchema).optional(),
  slots: z.record(z.string(), requirementSchema).optional(),
  public: z.union([z.literal(true), z.array(z.string().min(1))]).optional(),
  capabilitiesPath: z.string().min(1).optional(),
});

const KEY = /^[A-Za-z0-9_][A-Za-z0-9_.:/-]*$/;

/**
 * Reads a requirement as typed on the command line:
 *   `invoice.update`              one key
 *   `invoice.update+finance.all`  all of them
 *   `invoice.update|admin.all`    any of them (`+` binds tighter than `|`)
 * `{entity}`, `{field}`, `{operation}` and `{action}` are replaced, so one flag covers several names.
 */
export function parseRequirement(text: string, vars: Record<string, string> = {}): Requirement {
  const filled = text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      throw new CliError({ code: "BAD_FLAG", message: `"${text}" uses ${match}, which has no meaning here.`, fix: `Use one of: ${Object.keys(vars).map((key) => `{${key}}`).join(", ") || "(no placeholders here)"}.` });
    }
    return value;
  });
  const key = (part: string): Requirement => {
    const value = part.trim();
    if (!KEY.test(value)) {
      throw new CliError({
        code: "BAD_FLAG",
        message: value ? `"${value}" is not a valid permission key.` : `"${text}" has an empty permission key.`,
        fix: "Use letters, digits, dots, colons, dashes and underscores, for example invoice.update. Join keys with + (all needed) or | (any is enough).",
      });
    }
    return { key: value };
  };
  const all = (part: string): Requirement => {
    const keys = part.split("+").map(key);
    return keys.length === 1 ? (keys[0] as Requirement) : { all: keys };
  };
  const options = filled.split("|").map(all);
  return options.length === 1 ? (options[0] as Requirement) : { any: options };
}

/** The message a prompt shows for a requirement that cannot be read, or nothing when it is fine. */
export function requirementProblem(text: string, vars: Record<string, string>): string | undefined {
  try {
    parseRequirement(text, vars);
    return undefined;
  } catch (error) {
    return error instanceof CliError ? error.problem.message : String(error);
  }
}

/** A requirement as one line of text, for the terminal. */
export function formatRequirement(requirement: Requirement | undefined, nested = false): string {
  if (!requirement) return "everyone";
  if ("key" in requirement) return requirement.key;
  const text = "all" in requirement ? requirement.all.map((entry) => formatRequirement(entry, true)).join(" + ") : requirement.any.map((entry) => formatRequirement(entry, true)).join(" | ");
  return nested ? `(${text})` : text;
}

export type EntityInfo = {
  /** The model's entity name: the key forms and tables look their rules up by. */
  entity: string;
  /** The entity's folder name. */
  folder: string;
  /** Absolute path of the access file, whether it exists or not. */
  file: string;
  exportName: string;
  access?: AccessDef;
  /** Why the access file could not be used, when it exists but is broken. */
  problem?: string;
  /** Everything a rule can name: the model's fields plus fields that are only written (a password). */
  fields: string[];
  operations: { id: string; kind: string }[];
  /** Write fields per operation, to tell when a limited field is a required one. */
  writes: { id: string; kind: string; fields: Record<string, FieldDef>; /** Sends only changed fields. */ partial?: boolean; /** The API keeps what is missing from a request. */ keepsMissing?: boolean }[];
  /** Row actions and table features of the entity's tables. */
  actions: { id: string; what: "row action" | "table tool" }[];
  /** Sections of the entity's forms, with the endpoint each form is of. */
  sections: { id: string; operation: string }[];
  /** Named parts the entity's tables take from the app (row details panels). */
  slots: string[];
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object";

async function tryImport(file: string, projectRoot: string): Promise<Record<string, unknown> | undefined> {
  if (!existsSync(file)) return undefined;
  try {
    return await importProjectModule(file, projectRoot);
  } catch {
    return undefined;
  }
}

export type LoadedAccess = { exportName: string; access: AccessDef } | { problem: string };

/** Reads one access file. `undefined` when there is none. */
export async function loadAccessFile(file: string, projectRoot: string): Promise<LoadedAccess | undefined> {
  if (!existsSync(file)) return undefined;
  let exported: Record<string, unknown>;
  try {
    exported = await importProjectModule(file, projectRoot);
  } catch (error) {
    return { problem: `could not be loaded: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` };
  }
  const found = Object.entries(exported).find(([, value]) => isObject(value) && typeof value.entity === "string");
  if (!found) return { problem: "exports no access definition (`export const … = defineAccess({ … })`)" };
  const parsed = accessSchema.safeParse(found[1]);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { problem: `is not valid at ${issue?.path.join(".") || "(root)"}: ${issue?.message ?? "unknown problem"}` };
  }
  return { exportName: found[0], access: found[1] as AccessDef };
}

const accessFiles = (loaded: LoadedConfig) => [...new Set(loaded.layout.scanRoots.flatMap((scanRoot) => findFiles(scanRoot, [".access.ts"])))].sort();

/** Every generated entity with what its rules can name: fields, endpoints, row actions and table tools. */
export async function discoverEntities(loaded: LoadedConfig): Promise<EntityInfo[]> {
  const { projectRoot } = loaded;
  const sources = [...new Set(loaded.layout.scanRoots.flatMap((scanRoot) => findFiles(scanRoot, [".source.json"])))].sort();
  const entities: EntityInfo[] = [];

  for (const sourceFile of sources) {
    let source: SourceFile;
    try {
      source = JSON.parse(readFileSync(sourceFile, "utf8")) as SourceFile;
    } catch {
      continue;
    }
    const dir = path.dirname(sourceFile);
    const folder = source.resource ?? path.basename(sourceFile, ".source.json");
    const modelModule = await tryImport(path.join(dir, `${folder}.model.ts`), projectRoot);
    const model = Object.values(modelModule ?? {}).find((value) => isObject(value) && typeof value.entity === "string" && isObject(value.fields)) as { entity: string; fields: Record<string, FieldDef> } | undefined;
    const fields = new Set(Object.keys(model?.fields ?? {}));
    const operations = new Map<string, string>();
    const writes: EntityInfo["writes"] = [];
    const actions = new Map<string, EntityInfo["actions"][number]["what"]>();
    const sections: EntityInfo["sections"] = [];
    const slots = new Set<string>();

    for (const [id, operation] of Object.entries(source.operations ?? {})) {
      operations.set(id, operation.kind);
      if (operation.form) {
        const module = await tryImport(path.resolve(projectRoot, operation.form), projectRoot);
        const form = Object.values(module ?? {}).find((value) => isObject(value) && isObject(value.operation) && Array.isArray(value.sections)) as { sections?: { id?: string }[]; operation: { write?: { fields?: Record<string, FieldDef> }; partial?: boolean; ignoresUnauthorizedFields?: boolean } } | undefined;
        for (const section of form?.sections ?? []) if (typeof section.id === "string") sections.push({ id: section.id, operation: id });
        const written = form?.operation.write?.fields;
        if (written) {
          writes.push({ id, kind: operation.kind, fields: written, partial: form?.operation.partial === true, keepsMissing: form?.operation.ignoresUnauthorizedFields === true });
          for (const name of Object.keys(written)) fields.add(name);
        }
      }
      if (operation.table) {
        const module = await tryImport(path.resolve(projectRoot, operation.table), projectRoot);
        const table = Object.values(module ?? {}).find((value) => isObject(value) && isObject(value.query) && Array.isArray(value.columns)) as
          | { query: { remove?: { operationId?: string } }; edit?: { operation?: { id?: string; kind?: string; write?: { fields?: Record<string, FieldDef> }; partial?: boolean; ignoresUnauthorizedFields?: boolean } }; rowActions?: { id: string }[]; features?: { name: string; options?: { slot?: unknown } }[] }
          | undefined;
        const remove = table?.query.remove?.operationId;
        if (remove && !operations.has(remove)) operations.set(remove, "delete");
        const saved = table?.edit?.operation?.id;
        if (saved && !operations.has(saved)) operations.set(saved, "update");
        // Rows edited in a table are written through this endpoint too.
        const savedFields = table?.edit?.operation?.write?.fields;
        if (saved && savedFields && !writes.some((write) => write.id === saved)) {
          writes.push({ id: saved, kind: table?.edit?.operation?.kind ?? "update", fields: savedFields, partial: table?.edit?.operation?.partial === true, keepsMissing: table?.edit?.operation?.ignoresUnauthorizedFields === true });
        }
        for (const action of table?.rowActions ?? []) actions.set(action.id, "row action");
        for (const feature of table?.features ?? []) {
          if (!actions.has(feature.name)) actions.set(feature.name, "table tool");
          if (typeof feature.options?.slot === "string") slots.add(feature.options.slot);
        }
      }
    }

    const entity = model?.entity ?? folder;
    const file = path.join(dir, `${folder}.access.ts`);
    const existing = await loadAccessFile(file, projectRoot);
    entities.push({
      entity,
      folder,
      file,
      exportName: existing && "exportName" in existing ? existing.exportName : `${camel(folder)}Access`,
      access: existing && "access" in existing ? existing.access : undefined,
      problem: existing && "problem" in existing ? existing.problem : undefined,
      fields: [...fields],
      operations: [...operations].map(([id, kind]) => ({ id, kind })),
      writes,
      actions: [...actions].map(([id, what]) => ({ id, what })),
      sections,
      slots: [...slots],
    });
  }
  return entities;
}

/** One thing to limit. Requirements are text, as typed (`a+b`, `a|b`, with placeholders). */
export type AccessChange =
  | { target: "entity"; view: string }
  | { target: "fields"; names: string[]; view?: string; edit?: string; create?: string; recordScoped?: boolean }
  | { target: "operations"; ids: string[]; require: string }
  | { target: "actions"; ids: string[]; require: string; recordAction?: string }
  | { target: "sections"; ids: string[]; view: string }
  | { target: "slots"; ids: string[]; view: string }
  /** For strict mode: these endpoints and actions are for everyone who can see the entity. "*" is all of them. */
  | { target: "public"; names: string[] };

export type AccessRemoval = { view?: boolean; fields?: string[]; operations?: string[]; actions?: string[]; sections?: string[]; slots?: string[]; public?: string[]; all?: boolean };

const quote = (text: string) => `"${text}"`;

/** The flag-based command that does what the wizard did, to paste into a script. */
export function equivalentAccessCommand(entity: string, change: AccessChange): string {
  const parts = ["ftg access set", entity];
  if (change.target === "entity") parts.push("--view", quote(change.view));
  else if (change.target === "fields") {
    parts.push("--field", change.names.join(","));
    if (change.view) parts.push("--view", quote(change.view));
    if (change.edit) parts.push("--edit", quote(change.edit));
    if (change.create) parts.push("--create", quote(change.create));
    if (change.recordScoped) parts.push("--record-scoped");
  } else if (change.target === "operations") parts.push("--operation", change.ids.join(","), "--require", quote(change.require));
  else if (change.target === "sections") parts.push("--section", change.ids.join(","), "--view", quote(change.view));
  else if (change.target === "slots") parts.push("--slot", change.ids.join(","), "--view", quote(change.view));
  else if (change.target === "public") parts.push("--public", change.names.join(","));
  else {
    parts.push("--action", change.ids.join(","), "--require", quote(change.require));
    if (change.recordAction) parts.push("--record-action", quote(change.recordAction));
  }
  return parts.join(" ");
}

const filled = <T extends object>(record: T | undefined): T | undefined => (record && Object.keys(record).length > 0 ? record : undefined);

/** Same data, keys in one fixed order, so the file reads the same whoever wrote it. */
function ordered(access: AccessDef): AccessDef {
  const { format, entity, view, operations, fields, actions, sections, slots, public: open, capabilitiesPath, ...rest } = access;
  const orderedFields = Object.fromEntries(
    Object.entries(fields ?? {}).map(([name, rule]): [string, FieldAccess] => [name, { view: rule.view, edit: rule.edit, create: rule.create, recordScoped: rule.recordScoped || undefined }]),
  );
  const orderedActions = Object.fromEntries(Object.entries(actions ?? {}).map(([id, rule]): [string, ActionAccess] => [id, { use: rule.use, recordAction: rule.recordAction }]));
  const all = { format, entity, view, operations: filled(operations), fields: filled(orderedFields), actions: filled(orderedActions), sections: filled(sections), slots: filled(slots), public: open === true || (Array.isArray(open) && open.length > 0) ? open : undefined, capabilitiesPath, ...rest };
  // Nothing that is not set is kept, so the object is the same in the file and in --json.
  return JSON.parse(JSON.stringify(all)) as AccessDef;
}

/** An access file with no rule left limits nothing, so it is removed instead of kept empty. */
const limitsNothing = (access: AccessDef) => !access.view && !filled(access.operations) && !filled(access.fields) && !filled(access.actions) && !filled(access.sections) && !filled(access.slots) && access.public === undefined;

/** The rules of one entity as lines of text. */
export function describeAccess(access: AccessDef): string[] {
  const more = [
    ...Object.entries(access.sections ?? {}).map(([id, requirement]) => `section ${id}: needs ${formatRequirement(requirement)} to be seen`),
    ...Object.entries(access.slots ?? {}).map(([id, requirement]) => `slot ${id}: needs ${formatRequirement(requirement)}`),
    ...(access.public === true ? ["public: everything not limited above is open to whoever can see the entity"] : Array.isArray(access.public) && access.public.length > 0 ? [`public: ${access.public.join(", ")}`] : []),
  ];
  return [...describeRules(access), ...more];
}

function describeRules(access: AccessDef): string[] {
  const rows: [string, string][] = [];
  if (access.view) rows.push(["see the entity", formatRequirement(access.view)]);
  for (const [id, requirement] of Object.entries(access.operations ?? {})) rows.push([`endpoint ${id}`, formatRequirement(requirement)]);
  for (const [name, rule] of Object.entries(access.fields ?? {})) {
    const parts = [];
    if (rule.view) parts.push(`see: ${formatRequirement(rule.view)}`);
    if (rule.edit) parts.push(`change: ${formatRequirement(rule.edit)}`);
    if (rule.create) parts.push(`set when creating: ${formatRequirement(rule.create)}`);
    if (rule.recordScoped) parts.push("each record decides too");
    rows.push([`field ${name}`, parts.join(" · ")]);
  }
  for (const [id, rule] of Object.entries(access.actions ?? {})) {
    rows.push([`action ${id}`, `${formatRequirement(rule.use)}${rule.recordAction ? ` · the row must allow "${rule.recordAction}"` : ""}`]);
  }
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  return rows.map(([label, text]) => `${label.padEnd(width)}  ${text}`);
}

function accessFileContent(info: EntityInfo, access: AccessDef): string {
  return `import { defineAccess } from "${PACKAGE_NAME}";

/**
 * Who can see and change what on "${access.entity}", in every form and table of it.
 * Written by \`ftg access\`; you can edit it by hand too (comments are not kept when the command
 * rewrites it). Each key is a permission your backend grants to a user. These rules shape the
 * screen only: the server must enforce the same ones.
 */
export const ${info.exportName} = defineAccess(${printTs(ordered(access))});
`;
}

export const indexPath = (loaded: LoadedConfig) => path.join(loaded.root, "access.gen.ts");

type IndexEntry = { entity: string; exportName: string; file: string };

function indexFileContent(loaded: LoadedConfig, entries: IndexEntry[]): string {
  const file = indexPath(loaded);
  const sorted = [...entries].sort((a, b) => a.entity.localeCompare(b.entity));
  const imports = sorted.map((entry) => `import { ${entry.exportName} } from "${importSpecifier(loaded.projectRoot, file, entry.file.replace(/\.ts$/, ""), true)}";`);
  const map = Object.fromEntries(sorted.map((entry) => [entry.entity, raw(entry.exportName)]));
  return `// Generated by ftg. Do not edit: \`ftg access\` rewrites it.
import type { AccessDef } from "${PACKAGE_NAME}";
${imports.join("\n")}${imports.length > 0 ? "\n" : ""}
/**
 * The access rules of every limited entity. Pass it to the provider once, with your adapter:
 *   <FtgProvider access={access} permissions={permissions}>
 */
export const access: Record<string, AccessDef> = ${printTs(map)};
`;
}

/** Index entries for every access file on disk, with one file replaced or left out (the one being changed). */
async function indexEntries(loaded: LoadedConfig, changed?: { file: string; entry?: IndexEntry }, warnings?: Problem[]): Promise<IndexEntry[]> {
  const entries: IndexEntry[] = [];
  for (const file of accessFiles(loaded)) {
    if (changed && path.resolve(file) === path.resolve(changed.file)) continue;
    const existing = await loadAccessFile(file, loaded.projectRoot);
    if (!existing) continue;
    if ("problem" in existing) {
      warnings?.push({ code: "ACCESS_UNREADABLE", file: relativePosix(loaded.projectRoot, file), message: `The access file ${existing.problem}. It is left out of the index, so its rules do not apply.`, fix: "Fix the file, then run `ftg access sync`." });
      continue;
    }
    entries.push({ entity: existing.access.entity, exportName: existing.exportName, file });
  }
  if (changed?.entry) entries.push(changed.entry);
  return entries;
}

/** What to add to the app, shown the first time the index is written. */
function wiring(loaded: LoadedConfig): string[] {
  const from = importSpecifier(loaded.projectRoot, path.join(loaded.projectRoot, "src", "main.tsx"), indexPath(loaded).replace(/\.ts$/, ""), true);
  return [
    `import { createPermissionStore } from "${PACKAGE_NAME}/form";`,
    `import { access } from "${from}";`,
    "",
    "export const permissions = createPermissionStore();",
    "// after sign-in, with the keys your backend returns for this user:",
    "permissions.set(keys);",
    "",
    "<FtgProvider access={access} permissions={permissions} …>",
  ];
}

async function find(loaded: LoadedConfig, entity: string): Promise<{ info: EntityInfo; entities: EntityInfo[] }> {
  const entities = await discoverEntities(loaded);
  const info = entities.find((entry) => entry.entity === entity || entry.folder === entity);
  if (!info) {
    throw new CliError({
      code: "ENTITY_UNKNOWN",
      message: `There is no entity "${entity}" in this project.`,
      fix: entities.length > 0 ? `Use one of: ${entities.map((entry) => entry.entity).join(", ")}.` : "Generate a form or table first: `ftg create`.",
    });
  }
  if (info.problem) {
    throw new CliError({ code: "ACCESS_UNREADABLE", file: relativePosix(loaded.projectRoot, info.file), message: `The access file of "${info.entity}" ${info.problem}.`, fix: "Fix the file, or delete it and set the rules again." });
  }
  return { info, entities };
}

/** Writes the access file (or removes it when nothing is limited any more) and the index. */
async function write(loaded: LoadedConfig, info: EntityInfo, next: AccessDef | undefined, dryRun: boolean | undefined, warnings: Problem[]) {
  const rel = (absolute: string) => relativePosix(loaded.projectRoot, absolute);
  const entries = await indexEntries(loaded, { file: info.file, entry: next ? { entity: next.entity, exportName: info.exportName, file: info.file } : undefined }, warnings);
  const planned: PlannedFile[] = [];
  if (next) planned.push({ path: info.file, rel: rel(info.file), content: accessFileContent(info, next), kind: "generated" });
  planned.push({ path: indexPath(loaded), rel: rel(indexPath(loaded)), content: indexFileContent(loaded, entries), kind: "generated" });
  const items = await plan(planned);
  const files = items.map((item) => ({ path: item.rel, action: item.action as string }));
  const removed = !next && existsSync(info.file);
  if (removed) files.unshift({ path: rel(info.file), action: "delete" });
  if (!dryRun) {
    await commit(items);
    if (removed) await rm(info.file);
  }
  return { files, firstTime: items.some((item) => item.rel === rel(indexPath(loaded)) && item.action === "create") };
}

/** A limited field that an endpoint requires: without the permission the request goes out without it. */
export function requiredFieldWarnings(info: EntityInfo, access: AccessDef, file?: string): Problem[] {
  const warnings: Problem[] = [];
  for (const [name, rule] of Object.entries(access.fields ?? {})) {
    if (!rule.view && !rule.edit && !rule.create && !rule.recordScoped) continue;
    // A request that sends only changed fields is not missing a field the user could not change.
    const needing = info.writes.filter((write) => !write.partial && write.fields[name]?.required).map((write) => write.id);
    if (needing.length === 0) continue;
    warnings.push({
      code: "ACCESS_REQUIRED_FIELD",
      file,
      field: name,
      message: `"${name}" is limited, but ${needing.join(" and ")} require${needing.length === 1 ? "s" : ""} it. A user without the permission sends the request without "${name}".`,
      fix: "Make sure the API accepts that (a default on create, the stored value on update), or do not limit a required field.",
    });
  }
  return warnings;
}

/**
 * An endpoint that takes the whole record, on an entity with limited fields: a user who may not
 * change a field sends the record without it, and what the API does then decides whether the
 * stored value survives.
 */
export function fullUpdateWarnings(info: EntityInfo, access: AccessDef, file?: string): Problem[] {
  const limited = Object.entries(access.fields ?? {}).filter(([, rule]) => rule.view || rule.edit || rule.recordScoped).map(([name]) => name);
  if (limited.length === 0) return [];
  return info.writes
    .filter((write) => write.kind !== "create" && !write.partial && !write.keepsMissing && limited.some((name) => write.fields[name]))
    .map((write) => ({
      code: "ACCESS_FULL_UPDATE",
      file,
      operation: write.id,
      message: `"${write.id}" sends the whole record, and ${limited.filter((name) => write.fields[name]).map((name) => `"${name}"`).join(", ")} can be limited. A user who may not change a field sends the record without it, so the stored value is kept only if the API keeps it.`,
      fix: "Use the entity's PATCH endpoint (only changed fields are sent), or, if the API keeps the stored value of a missing field, say so with `ignoresUnauthorizedFields: true` in the api file.",
    }));
}

export type AccessSetOptions = { cwd: string; entity: string; changes: AccessChange[]; dryRun?: boolean };

/** Adds or changes rules of one entity. What is not named stays as it is. */
export async function runAccessSet(options: AccessSetOptions): Promise<CommandResult> {
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const { info } = await find(loaded, options.entity);
  const entity = info.entity;
  const warnings: Problem[] = [];
  const next: AccessDef = structuredClone(info.access ?? { format: SCHEMA_FORMAT, entity });
  const unknown = (kind: string, code: string, names: string[], known: string[]) => {
    const bad = names.filter((name) => !known.includes(name));
    if (bad.length > 0) {
      throw new CliError({ code, message: `"${entity}" has no ${kind} named ${bad.map((name) => `"${name}"`).join(", ")}.`, fix: known.length > 0 ? `Use one of: ${known.join(", ")}.` : `"${entity}" has no ${kind}s yet.` });
    }
  };

  if (options.changes.length === 0) {
    throw new CliError({
      code: "MISSING_FLAG",
      message: "Nothing to limit was named.",
      fix: "Pass --view <key> (the whole entity), --field <names> with --view/--edit, --operation <ids> with --require, or --action <ids> with --require. Or run `ftg access set` in a terminal to be asked.",
    });
  }

  for (const change of options.changes) {
    if (change.target === "entity") next.view = parseRequirement(change.view, { entity });
    else if (change.target === "fields") {
      unknown("field", "FIELD_UNKNOWN", change.names, info.fields);
      if (!change.view && !change.edit && !change.create && change.recordScoped === undefined) {
        throw new CliError({ code: "MISSING_FLAG", message: "--field says which fields, but not what they need.", fix: "Add --view <key> (needed to see them), --edit <key> (needed to change them), --create <key> or --record-scoped." });
      }
      next.fields ??= {};
      for (const name of change.names) {
        const vars = { entity, field: name };
        const rule: FieldAccess = { ...next.fields[name] };
        if (change.view) rule.view = parseRequirement(change.view, vars);
        if (change.edit) rule.edit = parseRequirement(change.edit, vars);
        if (change.create) rule.create = parseRequirement(change.create, vars);
        if (change.recordScoped !== undefined) rule.recordScoped = change.recordScoped;
        next.fields[name] = rule;
      }
    } else if (change.target === "sections") {
      // "main", or "updateUser:main" for the form of one endpoint only.
      unknown("form section", "SECTION_UNKNOWN", change.ids, [...new Set(info.sections.flatMap((section) => [section.id, `${section.operation}:${section.id}`]))]);
      next.sections ??= {};
      for (const id of change.ids) next.sections[id] = parseRequirement(change.view, { entity, section: id.split(":").pop() as string });
    } else if (change.target === "slots") {
      next.slots ??= {};
      for (const id of change.ids) {
        if (!info.slots.includes(id)) warnings.push({ code: "ACCESS_SLOT_UNUSED", message: `No table of "${entity}" has a part named "${id}" yet, so this rule limits nothing for now.`, fix: info.slots.length > 0 ? `Known names: ${info.slots.join(", ")}.` : 'A slot is the name a table gives its row details: { name: "row-expand", options: { slot: "…" } }.' });
        next.slots[id] = parseRequirement(change.view, { entity, slot: id });
      }
    } else if (change.target === "public") {
      if (change.names.includes("*")) next.public = true;
      else {
        unknown("endpoint or action", "SURFACE_UNKNOWN", change.names, [...info.operations.map((operation) => operation.id), ...info.actions.map((action) => action.id)]);
        next.public = next.public === true ? true : [...new Set([...(next.public ?? []), ...change.names])];
      }
    } else if (change.target === "operations") {
      unknown("endpoint", "OPERATION_UNKNOWN", change.ids, info.operations.map((operation) => operation.id));
      next.operations ??= {};
      for (const id of change.ids) next.operations[id] = parseRequirement(change.require, { entity, operation: id });
    } else {
      next.actions ??= {};
      for (const id of change.ids) {
        if (!info.actions.some((action) => action.id === id)) {
          warnings.push({ code: "ACCESS_ACTION_UNUSED", action: id, message: `No table of "${entity}" has a row action or tool named "${id}" yet, so this rule limits nothing for now.`, fix: info.actions.length > 0 ? `Known names: ${info.actions.map((action) => action.id).join(", ")}.` : "Generate a table for this entity, or add the row action." });
        }
        const recordAction = change.recordAction?.split("{action}").join(id);
        next.actions[id] = { use: parseRequirement(change.require, { entity, action: id }), recordAction: recordAction ?? next.actions[id]?.recordAction };
      }
    }
  }

  warnings.push(...requiredFieldWarnings(info, next));
  const written = await write(loaded, info, next, options.dryRun, warnings);
  return {
    ok: true,
    command: "access set",
    dryRun: Boolean(options.dryRun),
    entity,
    file: relativePosix(loaded.projectRoot, info.file),
    access: ordered(next),
    rules: describeAccess(next),
    keys: accessKeys(next),
    files: written.files,
    warnings,
    wiring: written.firstTime ? wiring(loaded) : [],
  };
}

export type AccessRemoveOptions = { cwd: string; entity: string; remove: AccessRemoval; dryRun?: boolean };

/** Takes rules away. When nothing is limited any more, the access file itself is removed. */
export async function runAccessRemove(options: AccessRemoveOptions): Promise<CommandResult> {
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const { info } = await find(loaded, options.entity);
  const { remove } = options;
  const warnings: Problem[] = [];
  const removed: string[] = [];
  if (!remove.all && !remove.view && !remove.fields?.length && !remove.operations?.length && !remove.actions?.length && !remove.sections?.length && !remove.slots?.length && !remove.public?.length) {
    throw new CliError({ code: "MISSING_FLAG", message: "Nothing to remove was named.", fix: "Pass --view, --field <names>, --operation <ids>, --action <ids>, --section <ids>, --slot <names>, --public <names>, or --all to lift every limit of the entity." });
  }
  let next: AccessDef | undefined = info.access ? structuredClone(info.access) : undefined;
  if (next && remove.all) {
    removed.push("everything");
    next = undefined;
  } else if (next) {
    if (remove.view && next.view) {
      delete next.view;
      removed.push("view");
    }
    const drop = (label: string, record: Record<string, unknown> | undefined, names: string[] | undefined) => {
      for (const name of names ?? []) {
        if (record && name in record) {
          delete record[name];
          removed.push(`${label} ${name}`);
        } else warnings.push({ code: "NOTHING_TO_REMOVE", message: `"${info.entity}" has no rule for ${label} "${name}".` });
      }
    };
    drop("field", next.fields, remove.fields);
    drop("endpoint", next.operations, remove.operations);
    drop("action", next.actions, remove.actions);
    drop("section", next.sections, remove.sections);
    drop("slot", next.slots, remove.slots);
    // No longer called public: back to needing a rule (or to being reported in strict mode).
    if (remove.public?.length && next.public !== undefined) {
      const left = remove.public.includes("*") || next.public === true ? [] : next.public.filter((name) => !remove.public?.includes(name));
      if (left.length > 0) next.public = left;
      else delete next.public;
      removed.push(`public ${remove.public.join(", ")}`);
    }
    if (limitsNothing(next)) next = undefined;
  }
  if (!info.access) warnings.push({ code: "NOTHING_TO_REMOVE", message: `"${info.entity}" has no access rules.` });

  const written = await write(loaded, info, next, options.dryRun, warnings);
  return {
    ok: true,
    command: "access remove",
    dryRun: Boolean(options.dryRun),
    entity: info.entity,
    file: relativePosix(loaded.projectRoot, info.file),
    removed,
    access: next ? ordered(next) : null,
    rules: next ? describeAccess(next) : [],
    keys: next ? accessKeys(next) : [],
    files: written.files,
    warnings,
  };
}

/** What is limited, per entity, and every permission key the project uses. Reads only. */
export async function runAccessList(options: { cwd: string; entity?: string }): Promise<CommandResult> {
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const all = await discoverEntities(loaded);
  const chosen = options.entity ? [(await find(loaded, options.entity)).info] : all;
  const entities = chosen.map((info) => ({
    entity: info.entity,
    file: relativePosix(loaded.projectRoot, info.file),
    limited: Boolean(info.access),
    problem: info.problem,
    access: info.access ? ordered(info.access) : null,
    rules: info.access ? describeAccess(info.access) : [],
    keys: info.access ? accessKeys(info.access) : [],
    // What a rule can name, so a script or an agent does not have to guess.
    available: { fields: info.fields, operations: info.operations.map((operation) => operation.id), actions: info.actions.map((action) => action.id), sections: [...new Set(info.sections.map((section) => section.id))], slots: info.slots },
  }));
  return {
    ok: true,
    command: "access list",
    index: relativePosix(loaded.projectRoot, indexPath(loaded)),
    entities,
    keys: [...new Set(entities.flatMap((entry) => entry.keys))].sort(),
  };
}

export type Surface = {
  entity: string;
  kind: "entity" | "form" | "table" | "endpoint" | "section" | "field" | "action" | "slot";
  name: string;
  /** What it needs, as text (`a+b`, `a|b`); null when nothing is asked. */
  requirement: string | null;
  /**
   * - `limited`: it has a rule of its own.
   * - `inherited`: no rule of its own, but the entity as a whole has one.
   * - `public`: declared open to everyone who can see the entity.
   * - `open`: nothing says who may use it.
   */
  status: "limited" | "inherited" | "public" | "open";
};

/**
 * Every place of the generated forms and tables where a permission can apply (the entity, each
 * form and table, each form section, field, row action, table tool and slot), with what it
 * needs today. The list a team goes through when it decides who may do what.
 */
export async function runAccessInventory(options: { cwd: string; entity?: string }): Promise<CommandResult> {
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const chosen = options.entity ? [(await find(loaded, options.entity)).info] : await discoverEntities(loaded);
  const strict = loaded.config.access?.strict === true;
  const surfaces: Surface[] = [];
  for (const info of chosen) {
    const access = info.access;
    const entity = info.entity;
    const isPublic = (name: string) => access?.public === true || (Array.isArray(access?.public) && access.public.includes(name));
    const add = (kind: Surface["kind"], name: string, requirement: Requirement | undefined, fallback: Surface["status"]) =>
      surfaces.push({ entity, kind, name, requirement: requirement ? formatRequirement(requirement) : null, status: requirement ? "limited" : fallback });
    const under = (name: string): Surface["status"] => (isPublic(name) ? "public" : access?.view ? "inherited" : "open");
    add("entity", entity, access?.view, access?.public === true ? "public" : "open");
    for (const operation of info.operations) add(operation.kind === "list" ? "table" : operation.kind === "delete" ? "endpoint" : "form", operation.id, access?.operations?.[operation.id], under(operation.id));
    for (const section of info.sections) {
      const own = access?.sections?.[`${section.operation}:${section.id}`] ?? access?.sections?.[section.id];
      add("section", `${section.operation}:${section.id}`, own, access?.view || access?.operations?.[section.operation] ? "inherited" : "open");
    }
    for (const name of info.fields) {
      const rule = access?.fields?.[name];
      const parts = [rule?.view ? `see: ${formatRequirement(rule.view)}` : "", rule?.edit ? `change: ${formatRequirement(rule.edit)}` : "", rule?.create ? `set when creating: ${formatRequirement(rule.create)}` : "", rule?.recordScoped ? "each record decides too" : ""].filter(Boolean);
      surfaces.push({ entity, kind: "field", name, requirement: parts.length > 0 ? parts.join("; ") : null, status: parts.length > 0 ? "limited" : access?.view ? "inherited" : "open" });
    }
    for (const action of info.actions) add("action", action.id, access?.actions?.[action.id]?.use, isPublic(action.id) ? "public" : "open");
    for (const slot of info.slots) add("slot", slot, access?.slots?.[slot], access?.view ? "inherited" : "open");
  }
  const count = (status: Surface["status"]) => surfaces.filter((surface) => surface.status === status).length;
  // What strict mode would refuse: a form, table or action nobody said anything about.
  const undeclared = surfaces.filter((surface) => surface.status === "open" && (surface.kind === "form" || surface.kind === "table" || surface.kind === "endpoint" || surface.kind === "action"));
  return {
    ok: true,
    command: "access inventory",
    strict,
    surfaces,
    summary: { total: surfaces.length, limited: count("limited"), inherited: count("inherited"), public: count("public"), open: count("open") },
    undeclared: undeclared.map((surface) => ({ entity: surface.entity, kind: surface.kind, name: surface.name })),
    keys: [...new Set(chosen.flatMap((info) => (info.access ? accessKeys(info.access) : [])))].sort(),
  };
}

/** Rewrites the index from the access files on disk, after files were added, moved or deleted by hand. */
export async function runAccessSync(options: { cwd: string; dryRun?: boolean }): Promise<CommandResult> {
  const loaded = await loadConfig(findProjectRoot(options.cwd));
  const warnings: Problem[] = [];
  const entries = await indexEntries(loaded, undefined, warnings);
  const file = indexPath(loaded);
  const rel = relativePosix(loaded.projectRoot, file);
  const items = await plan([{ path: file, rel, content: indexFileContent(loaded, entries), kind: "generated" }]);
  if (!options.dryRun) await commit(items);
  return {
    ok: true,
    command: "access sync",
    dryRun: Boolean(options.dryRun),
    index: rel,
    entities: entries.map((entry) => entry.entity).sort(),
    files: items.map((item) => ({ path: item.rel, action: item.action })),
    warnings,
  };
}

/** The entities the index file names, or why it could not be read. For `ftg validate`. */
export async function readIndex(loaded: LoadedConfig): Promise<{ entities: string[] } | { problem: string } | undefined> {
  const file = indexPath(loaded);
  if (!existsSync(file)) return undefined;
  try {
    const exported = await importProjectModule(file, loaded.projectRoot);
    return { entities: isObject(exported.access) ? Object.keys(exported.access) : [] };
  } catch (error) {
    return { problem: error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error) };
  }
}
