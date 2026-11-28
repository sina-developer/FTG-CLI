/**
 * What a user must be allowed to do. Capability keys (`finance.invoice.update`), never role
 * names. Plain data: a single key, all of several, or any of several. There is no "not" and no
 * wildcard, so a requirement can only narrow.
 */
export type Requirement = { key: string } | { all: Requirement[] } | { any: Requirement[] };

export type FieldAccess = {
  /** Needed to see the field. Without it the field is hidden in forms and its column is removed from tables. */
  view?: Requirement;
  /** Needed to change the field. Without it the field is shown disabled and is not sent. */
  edit?: Requirement;
  /** Needed to set the field on a create form. Default: the same as `edit`. */
  create?: Requirement;
  /**
   * The record itself must allow the field too: each row carries its own decisions
   * (`capabilities.fields.<name>.view` / `.update`). A row that does not say so is denied.
   */
  recordScoped?: boolean;
};

export type ActionAccess = {
  /** Needed to use the action. */
  use: Requirement;
  /** The row must allow it too: `capabilities.<recordAction>` must be true. */
  recordAction?: string;
};

/**
 * Who can see and change what on one entity. One file per entity, shared by every form and
 * table of that entity, so a rule is written once. It shapes the UI only: the server must
 * enforce the same rules and leave restricted values out of its responses.
 */
export type AccessDef = {
  format: number;
  entity: string;
  /** Needed to see the entity at all: its tables and forms are not drawn without it. */
  view?: Requirement;
  /** Per operationId (`createUser`, `updateUser`, `deleteUser`, `listUsers`): needed to use that endpoint's form, table or row action. */
  operations?: Record<string, Requirement>;
  fields?: Record<string, FieldAccess>;
  /** Per row action id (`edit`, `delete`, `approve`) or table feature name (`export`). */
  actions?: Record<string, ActionAccess>;
  /**
   * Per section of the entity's forms, by section id: needed to see that section. Without it the
   * section is not drawn, and its fields are neither checked nor sent. A key written as
   * `<operationId>:<sectionId>` applies to the form of that endpoint only.
   */
  sections?: Record<string, Requirement>;
  /** Per named part an app puts into a table (the row details panel a `row-expand` feature names in `options.slot`): needed to get it. */
  slots?: Record<string, Requirement>;
  /**
   * For strict mode (`access: { strict: true }` in ftg.config.ts), where every form, table and
   * action must say who may use it: the ones meant for everyone who can see the entity. Endpoint
   * ids and action names, or `true` for all of them.
   */
  public?: true | string[];
  /** Where each record keeps its own decisions. Default: `capabilities`. */
  capabilitiesPath?: string;
};

export function defineAccess(access: AccessDef): AccessDef {
  return access;
}

export type PermissionStatus = "ready" | "loading" | "error";

/**
 * How ftg asks the project's permission system. The project supplies it once, on the provider;
 * ftg depends on no permission library. Both members are hooks.
 */
export type PermissionAdapter = {
  /** Whether the user's permissions are known yet. Anything but "ready" is treated as denied. */
  useStatus: () => PermissionStatus;
  /** A function that says whether the user has one capability. Keep its identity stable while the answer set is. */
  useCheck: () => (key: string) => boolean;
  /**
   * Who the answers are for, as one piece of text: a user ID, with the company or tenant when the
   * app has those. When it changes, forms and tables let go of everything loaded and typed under
   * the old one, so one user never sees what was fetched for another. Optional: without it
   * nothing is ever cleared.
   */
  useScope?: () => string;
};

/** An adapter with a fixed set of capabilities. For tests, previews and simple apps. */
export function createStaticPermissions(granted: Iterable<string> | "all", status: PermissionStatus = "ready", scope = ""): PermissionAdapter {
  const keys = granted === "all" ? undefined : new Set(granted);
  const check = (key: string) => (keys ? keys.has(key) : true);
  return { useStatus: () => status, useCheck: () => check, useScope: () => scope };
}

type Check = (key: string) => boolean;

/** Whether a requirement is met. No requirement means nothing is asked. */
export function allows(requirement: Requirement | undefined, can: Check): boolean {
  if (!requirement) return true;
  if ("key" in requirement) return can(requirement.key);
  if ("all" in requirement) return requirement.all.length > 0 && requirement.all.every((entry) => allows(entry, can));
  return requirement.any.some((entry) => allows(entry, can));
}

export function requirementKeys(requirement: Requirement | undefined): string[] {
  if (!requirement) return [];
  if ("key" in requirement) return [requirement.key];
  return ("all" in requirement ? requirement.all : requirement.any).flatMap(requirementKeys);
}

/** Every capability key an access file mentions, in order of appearance. */
export function accessKeys(access: AccessDef): string[] {
  const keys = [
    ...requirementKeys(access.view),
    ...Object.values(access.operations ?? {}).flatMap(requirementKeys),
    ...Object.values(access.fields ?? {}).flatMap((field) => [...requirementKeys(field.view), ...requirementKeys(field.edit), ...requirementKeys(field.create)]),
    ...Object.values(access.actions ?? {}).flatMap((action) => requirementKeys(action.use)),
    ...Object.values(access.sections ?? {}).flatMap(requirementKeys),
    ...Object.values(access.slots ?? {}).flatMap(requirementKeys),
  ];
  return [...new Set(keys)];
}

type Capabilities = { update?: boolean; fields?: Record<string, { view?: boolean; update?: boolean }>; [action: string]: unknown };

/** A record's own decisions, as the backend sent them. */
export function recordCapabilities(access: AccessDef | undefined, record: Record<string, unknown> | undefined): Capabilities | undefined {
  const value = record?.[access?.capabilitiesPath ?? "capabilities"];
  return value && typeof value === "object" ? (value as Capabilities) : undefined;
}

export type FieldDecision = "hidden" | "disabled" | "enabled";

/**
 * What a form does with one field. Decisions only narrow: no view means hidden; view without
 * edit means disabled. A record-scoped field also needs the record's own yes.
 */
export function fieldDecision(access: AccessDef | undefined, name: string, mode: "create" | "edit", can: Check, record?: Record<string, unknown>): FieldDecision {
  const rule = access?.fields?.[name];
  if (!rule) return "enabled";
  if (!allows(rule.view, can)) return "hidden";
  const own = rule.recordScoped && mode === "edit" ? (recordCapabilities(access, record)?.fields?.[name] ?? {}) : undefined;
  if (own && own.view !== true) return "hidden";
  if (!allows(mode === "create" ? (rule.create ?? rule.edit) : rule.edit, can)) return "disabled";
  if (own && own.update !== true) return "disabled";
  return "enabled";
}

/** Whether a table shows a column at all (the global decision; a single row can still deny its cell). */
export function columnAllowed(access: AccessDef | undefined, name: string, can: Check): boolean {
  return allows(access?.fields?.[name]?.view, can);
}

/** Whether one row lets its cell be seen. Only record-scoped fields ask the row. */
export function cellAllowed(access: AccessDef | undefined, name: string, row: Record<string, unknown>): boolean {
  if (!access?.fields?.[name]?.recordScoped) return true;
  return recordCapabilities(access, row)?.fields?.[name]?.view === true;
}

/** Whether an action is offered at all (the global decision). */
export function actionAllowed(access: AccessDef | undefined, id: string, can: Check, operationId?: string): boolean {
  return allows(access?.actions?.[id]?.use, can) && allows(operationId ? access?.operations?.[operationId] : undefined, can);
}

/** Whether one row lets an action be used on it. Only actions with `recordAction` ask the row. */
export function rowActionAllowed(access: AccessDef | undefined, id: string, row: Record<string, unknown>): boolean {
  const recordAction = access?.actions?.[id]?.recordAction;
  if (!recordAction) return true;
  return recordCapabilities(access, row)?.[recordAction] === true;
}

/** Whether a section of the form of one endpoint is drawn. A rule for that form alone and a rule for the section anywhere both have to be met. */
export function sectionAllowed(access: AccessDef | undefined, operationId: string, sectionId: string, can: Check): boolean {
  return allows(access?.sections?.[sectionId], can) && allows(access?.sections?.[`${operationId}:${sectionId}`], can);
}

/** Whether a named part of a table (a row details panel) is given to this user. */
export function slotAllowed(access: AccessDef | undefined, slot: string, can: Check): boolean {
  return allows(access?.slots?.[slot], can);
}

/** Whether an entity's rules say who may use a form, a table or an action: by a requirement, or by calling it public. */
export function declaresAccess(access: AccessDef | undefined, kind: "operation" | "action", name: string): boolean {
  if (!access) return false;
  if (access.public === true || (Array.isArray(access.public) && access.public.includes(name))) return true;
  // What the whole entity needs covers its forms and tables; an action has to be named itself.
  return kind === "operation" ? Boolean(access.view || access.operations?.[name]) : Boolean(access.actions?.[name]);
}

/** Whether the entity's form or table for an operation is drawn at all. */
export function surfaceAllowed(access: AccessDef | undefined, operationId: string, can: Check): boolean {
  return allows(access?.view, can) && allows(access?.operations?.[operationId], can);
}
