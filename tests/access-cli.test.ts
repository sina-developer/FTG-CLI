import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const script = vi.hoisted(() => ({ answers: [] as unknown[], asked: [] as { type: string; message: string }[], notes: [] as { title?: string; body: string }[], logs: [] as string[] }));

vi.mock("@clack/prompts", () => {
  const next = (type: string) => async (options: { message: string; defaultValue?: string; validate?: (value: string) => string | undefined }) => {
    script.asked.push({ type, message: options.message });
    if (script.answers.length === 0) throw new Error(`No scripted answer for: ${options.message}`);
    const value = script.answers.shift();
    const problem = typeof value === "string" ? options.validate?.(value) : undefined;
    if (problem) throw new Error(`Rejected "${String(value)}": ${problem}`);
    return value;
  };
  const log = (text: string) => void script.logs.push(text);
  return {
    intro: log,
    outro: log,
    cancel: log,
    note: (body: string, title?: string) => void script.notes.push({ title, body }),
    log: { info: log, success: log, warn: log, error: log, step: log, message: log },
    isCancel: () => false,
    select: next("select"),
    text: next("text"),
    confirm: next("confirm"),
    multiselect: next("multiselect"),
  };
});

import { equivalentAccessCommand, formatRequirement, parseRequirement, readIndex, runAccessList, runAccessRemove, runAccessSet, runAccessSync } from "../src/cli/actions/access";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { runAccessWizard } from "../src/cli/commands/access";
import { loadConfig } from "../src/cli/project/config";
import { CliError } from "../src/cli/util/output";
import { makeProject } from "./helpers";

const spec = "openapi/core-api.yaml";
const ACCESS = "src/entities/user/model/user.access.ts";
const INDEX = "src/ftg/access.gen.ts";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const actions = (result: Record<string, unknown>) => Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);

async function problem(run: Promise<unknown> | (() => unknown)): Promise<CliError["problem"] & { exitCode: number }> {
  try {
    await (typeof run === "function" ? run() : run);
  } catch (error) {
    if (error instanceof CliError) return { ...error.problem, exitCode: error.exitCode };
    throw error;
  }
  throw new Error("expected the command to fail");
}

/** A project with a create form, an edit form and a table of users. */
async function project(): Promise<string> {
  const dir = makeProject({ tables: true });
  await runInit({ cwd: dir });
  await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], tables: ["listUsers"], tests: false });
  return dir;
}

beforeEach(() => {
  script.answers = [];
  script.asked = [];
  script.notes = [];
  script.logs = [];
});

describe("requirements on the command line", () => {
  it("reads one key, all of several and any of several", () => {
    expect(parseRequirement("invoice.update")).toEqual({ key: "invoice.update" });
    expect(parseRequirement("a+b")).toEqual({ all: [{ key: "a" }, { key: "b" }] });
    expect(parseRequirement("a | b")).toEqual({ any: [{ key: "a" }, { key: "b" }] });
    expect(parseRequirement("a+b|c")).toEqual({ any: [{ all: [{ key: "a" }, { key: "b" }] }, { key: "c" }] });
    expect(formatRequirement(parseRequirement("a+b|c"))).toBe("(a + b) | c");
    expect(formatRequirement(undefined)).toBe("everyone");
  });

  it("fills placeholders, so one flag covers several names", () => {
    expect(parseRequirement("{entity}.{field}.view", { entity: "user", field: "salary" })).toEqual({ key: "user.salary.view" });
  });

  it("refuses what could never match", async () => {
    expect((await problem(() => parseRequirement("a+"))).code).toBe("BAD_FLAG");
    expect((await problem(() => parseRequirement("user.*"))).code).toBe("BAD_FLAG");
    expect((await problem(() => parseRequirement("has space"))).code).toBe("BAD_FLAG");
    const unknown = await problem(() => parseRequirement("{entity}.{feild}", { entity: "user", field: "salary" }));
    expect(unknown.code).toBe("BAD_FLAG");
    expect(unknown.fix).toContain("{field}");
  });
});

describe("ftg access set", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await project();
  }, 60_000);

  it("shows what would be written without writing it", async () => {
    const result = await runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "fields", names: ["salary"], view: "user.salary.view" }], dryRun: true });
    expect(actions(result)).toEqual({ [ACCESS]: "create", [INDEX]: "create" });
    expect(result.dryRun).toBe(true);
    expect(existsSync(path.join(dir, ACCESS))).toBe(false);
    expect(existsSync(path.join(dir, INDEX))).toBe(false);
  });

  it("writes one access file per entity and an index the app passes to the provider", async () => {
    const result = await runAccessSet({
      cwd: dir,
      entity: "user",
      changes: [{ target: "fields", names: ["salary", "phone"], view: "{entity}.{field}.view", edit: "{entity}.{field}.edit|admin.all" }],
    });
    expect(actions(result)).toEqual({ [ACCESS]: "create", [INDEX]: "create" });
    expect(result.keys).toEqual(["user.salary.view", "user.salary.edit", "admin.all", "user.phone.view", "user.phone.edit"]);
    // The first time, the command says how to wire it.
    expect((result.wiring as string[]).join("\n")).toContain('import { access } from "@/ftg/access.gen";');

    const file = read(dir, ACCESS);
    expect(file).toContain('import { defineAccess } from "ftg";');
    expect(file).toContain("export const userAccess = defineAccess({");
    expect(file).toContain('salary: {');
    expect(file).toContain('view: { key: "user.salary.view" }');
    expect(file).toContain('edit: { any: [{ key: "user.salary.edit" }, { key: "admin.all" }] }');

    const index = read(dir, INDEX);
    expect(index).toContain('import { userAccess } from "@/entities/user/model/user.access";');
    expect(index).toContain("export const access: Record<string, AccessDef> = { user: userAccess };");
    // The index loads, and holds the rules under the entity's name.
    expect(await readIndex(await loadConfig(dir))).toEqual({ entities: ["user"] });
  });

  it("adds to what is there and changes only what is named", async () => {
    const result = await runAccessSet({
      cwd: dir,
      entity: "user",
      changes: [
        { target: "entity", view: "user.view" },
        { target: "operations", ids: ["createUser", "updateUser"], require: "user.{operation}" },
        { target: "actions", ids: ["delete"], require: "user.delete", recordAction: "{action}" },
        { target: "fields", names: ["salary"], recordScoped: true },
      ],
    });
    expect(actions(result)).toEqual({ [ACCESS]: "overwrite", [INDEX]: "unchanged" });
    expect(result.wiring).toEqual([]);
    const access = result.access as Record<string, any>;
    expect(Object.keys(access)).toEqual(["format", "entity", "view", "operations", "fields", "actions"]);
    expect(access.view).toEqual({ key: "user.view" });
    expect(access.operations).toEqual({ createUser: { key: "user.createUser" }, updateUser: { key: "user.updateUser" } });
    expect(access.actions).toEqual({ delete: { use: { key: "user.delete" }, recordAction: "delete" } });
    // The earlier salary rule is kept; only the new part was added.
    expect(access.fields.salary).toEqual({ view: { key: "user.salary.view" }, edit: { any: [{ key: "user.salary.edit" }, { key: "admin.all" }] }, recordScoped: true });
    expect(access.fields.phone).toEqual({ view: { key: "user.phone.view" }, edit: { any: [{ key: "user.phone.edit" }, { key: "admin.all" }] } });
    expect(result.rules).toEqual([
      "see the entity       user.view",
      "endpoint createUser  user.createUser",
      "endpoint updateUser  user.updateUser",
      "field salary         see: user.salary.view · change: user.salary.edit | admin.all · each record decides too",
      "field phone          see: user.phone.view · change: user.phone.edit | admin.all",
      'action delete        user.delete · the row must allow "delete"',
    ]);
  });

  it("passes validate, which counts the access file", async () => {
    const result = await runValidate({ cwd: dir });
    expect(result.errors).toEqual([]);
    expect((result.checked as { access: number }).access).toBe(1);
  });

  it("warns when a limited field is one the API requires", async () => {
    const result = await runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "fields", names: ["email"], edit: "user.email.edit" }], dryRun: true });
    const warning = (result.warnings as { code: string; message: string; field: string }[]).find((entry) => entry.code === "ACCESS_REQUIRED_FIELD");
    expect(warning?.field).toBe("email");
    expect(warning?.message).toContain("createUser");
  });

  it("warns about an action no table has, but still writes the rule", async () => {
    const result = await runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "actions", ids: ["approve"], require: "user.approve" }], dryRun: true });
    expect(codes(result.warnings)).toContain("ACCESS_ACTION_UNUSED");
    expect((result.access as Record<string, any>).actions.approve).toEqual({ use: { key: "user.approve" } });
  });

  it("names the fix when something does not exist", async () => {
    const entity = await problem(runAccessSet({ cwd: dir, entity: "invoice", changes: [{ target: "entity", view: "x" }] }));
    expect(entity).toMatchObject({ code: "ENTITY_UNKNOWN", exitCode: 2 });
    expect(entity.fix).toContain("user");
    const field = await problem(runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "fields", names: ["salery"], view: "x" }] }));
    expect(field).toMatchObject({ code: "FIELD_UNKNOWN", exitCode: 2 });
    expect(field.fix).toContain("salary");
    expect((await problem(runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "operations", ids: ["removeUser"], require: "x" }] }))).code).toBe("OPERATION_UNKNOWN");
    expect((await problem(runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "fields", names: ["salary"] }] }))).code).toBe("MISSING_FLAG");
    expect((await problem(runAccessSet({ cwd: dir, entity: "user", changes: [] }))).code).toBe("MISSING_FLAG");
  });

  it("lists the rules, what can be named, and every key the backend must know", async () => {
    const result = await runAccessList({ cwd: dir });
    const entities = result.entities as { entity: string; limited: boolean; file: string; available: { fields: string[]; operations: string[]; actions: string[] } }[];
    expect(entities.map((entry) => entry.entity)).toEqual(["user"]);
    expect(entities[0]).toMatchObject({ limited: true, file: ACCESS });
    // Fields that are only written (not in the read shape) can be limited too.
    expect(entities[0]?.available.fields).toEqual(expect.arrayContaining(["salary", "email", "countryId", "country"]));
    expect(entities[0]?.available.operations).toEqual(expect.arrayContaining(["createUser", "updateUser", "listUsers", "deleteUser"]));
    expect(entities[0]?.available.actions).toEqual(expect.arrayContaining(["edit", "delete", "filters"]));
    expect(result.keys).toEqual([...(result.keys as string[])].sort());
    expect(result.keys).toContain("user.createUser");
    expect(result.index).toBe(INDEX);
  });

  it("removes single rules, and the file itself once nothing is limited", async () => {
    const one = await runAccessRemove({ cwd: dir, entity: "user", remove: { fields: ["phone", "nope"], view: true } });
    expect(one.removed).toEqual(["view", "field phone"]);
    expect(codes(one.warnings)).toEqual(["NOTHING_TO_REMOVE"]);
    expect(read(dir, ACCESS)).not.toContain("phone");
    expect(read(dir, ACCESS)).toContain("salary");

    expect((await problem(runAccessRemove({ cwd: dir, entity: "user", remove: {} }))).code).toBe("MISSING_FLAG");

    const dry = await runAccessRemove({ cwd: dir, entity: "user", remove: { all: true }, dryRun: true });
    expect(actions(dry)).toEqual({ [ACCESS]: "delete", [INDEX]: "overwrite" });
    expect(existsSync(path.join(dir, ACCESS))).toBe(true);

    const all = await runAccessRemove({ cwd: dir, entity: "user", remove: { all: true } });
    expect(all.access).toBeNull();
    expect(existsSync(path.join(dir, ACCESS))).toBe(false);
    expect(read(dir, INDEX)).toContain("export const access: Record<string, AccessDef> = {};");
    expect(read(dir, INDEX)).not.toContain("userAccess");
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);
  });
});

describe("ftg validate with access files", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await project();
    await runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "fields", names: ["salary"], view: "user.salary.view" }] });
  }, 60_000);

  const rewrite = (body: string) => writeFileSync(path.join(dir, ACCESS), `import { defineAccess } from "ftg";\n\nexport const userAccess = defineAccess(${body});\n`);

  it("catches a rule that protects nothing any more", async () => {
    rewrite('{ format: 1, entity: "user", fields: { salery: { view: { key: "user.salary.view" } } }, operations: { removeUser: { key: "x" } }, actions: { approve: { use: { key: "y" } } } }');
    const result = await runValidate({ cwd: dir });
    expect(result.ok).toBe(false);
    expect(codes(result.errors)).toEqual(["ACCESS_FIELD_UNKNOWN", "ACCESS_OPERATION_UNKNOWN"]);
    expect(codes(result.warnings)).toContain("ACCESS_ACTION_UNUSED");
  });

  it("catches a malformed requirement and rules for an entity that does not exist", async () => {
    rewrite('{ format: 1, entity: "user", fields: { salary: { view: { role: "admin" } } } }');
    expect(codes((await runValidate({ cwd: dir })).errors)).toContain("ACCESS_INVALID");
    rewrite('{ format: 1, entity: "invoice", view: { key: "invoice.view" } }');
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual(expect.arrayContaining(["ACCESS_ENTITY_UNKNOWN", "ACCESS_NOT_INDEXED"]));
  });

  it("checks keys against the catalog when the project keeps one", async () => {
    rewrite('{ format: 1, entity: "user", fields: { salary: { view: { key: "user.salary.veiw" } } } }');
    const config = path.join(dir, "ftg.config.ts");
    const original = readFileSync(config, "utf8");
    expect(original).toContain("registry: {");
    writeFileSync(config, original.replace("registry: {", 'registry: { permissionKeys: ["user.salary.view"],'));
    const result = await runValidate({ cwd: dir });
    expect(result.errors.map((entry) => [entry.code, entry.key])).toEqual([["PERMISSION_KEY_UNKNOWN", "user.salary.veiw"]]);
    writeFileSync(config, original);
  });

  it("notices rules the app does not load, and sync repairs the index", async () => {
    rewrite('{ format: 1, entity: "user", fields: { salary: { view: { key: "user.salary.view" } } } }');
    rmSync(path.join(dir, INDEX));
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual(["ACCESS_NOT_INDEXED"]);
    const dry = await runAccessSync({ cwd: dir, dryRun: true });
    expect(actions(dry)).toEqual({ [INDEX]: "create" });
    expect(existsSync(path.join(dir, INDEX))).toBe(false);
    const result = await runAccessSync({ cwd: dir });
    expect(result.entities).toEqual(["user"]);
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);
  });

  it("refuses to build on an access file it cannot read", async () => {
    rewrite('{ format: 1, entity: "user", fields: { salary: { view: "user.salary.view" } } }');
    const failed = await problem(runAccessSet({ cwd: dir, entity: "user", changes: [{ target: "entity", view: "user.view" }] }));
    expect(failed).toMatchObject({ code: "ACCESS_UNREADABLE", exitCode: 2, file: ACCESS });
  });
});

describe("ftg access set, asked in a terminal", () => {
  it("asks what to limit, shows the result, and writes once", async () => {
    const dir = await project();
    script.answers = [
      "user", // which entity
      "fields", // what to limit
      ["salary", "phone"], // which fields
      "key", // who can see them
      "", // key to see: Enter takes the suggestion
      "key", // who can change them
      "{entity}.{field}.edit|admin.all",
      false, // each record decides too?
      "actions",
      ["delete"],
      "", // suggestion
      true, // each row decides too
      "done",
      true, // write
    ];
    expect(await runAccessWizard({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);

    const file = read(dir, ACCESS);
    expect(file).toContain('view: { key: "user.salary.view" }');
    expect(file).toContain('edit: { any: [{ key: "user.phone.edit" }, { key: "admin.all" }] }');
    expect(file).toContain('delete: { use: { key: "user.delete" }, recordAction: "delete" }');
    expect(read(dir, INDEX)).toContain("user: userAccess");

    const note = (title: string) => script.notes.find((entry) => entry.title === title)?.body ?? "";
    expect(note("Rules of user after this")).toContain("field salary");
    expect(note("Permission keys your backend must grant").split("\n")).toEqual(["user.salary.view", "user.salary.edit", "admin.all", "user.phone.view", "user.phone.edit", "user.delete"]);
    expect(note("Wire it once, where <FtgProvider> is")).toContain("createPermissionStore");
    expect(note("The same, as commands").split("\n")).toEqual([
      'ftg access set user --field salary,phone --view "user.{field}.view" --edit "{entity}.{field}.edit|admin.all"',
      'ftg access set user --action delete --require "user.delete" --record-action "{action}"',
    ]);
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);
  }, 60_000);

  it("writes nothing on a dry run or when the answer is no", async () => {
    const dir = await project();
    script.answers = ["user", "entity", "", "done"];
    expect(await runAccessWizard({ cwd: dir, dryRun: true })).toBe(0);
    expect(existsSync(path.join(dir, ACCESS))).toBe(false);
    script.answers = ["entity", "user.see", "done", false];
    expect(await runAccessWizard({ cwd: dir, entity: "user" })).toBe(0);
    expect(existsSync(path.join(dir, ACCESS))).toBe(false);
    expect(script.logs.at(-1)).toBe("Nothing was written.");
  }, 60_000);

  it("turns each answer into the command that repeats it", () => {
    expect(equivalentAccessCommand("user", { target: "entity", view: "user.view" })).toBe('ftg access set user --view "user.view"');
    expect(equivalentAccessCommand("user", { target: "operations", ids: ["createUser"], require: "user.create" })).toBe('ftg access set user --operation createUser --require "user.create"');
    expect(equivalentAccessCommand("user", { target: "fields", names: ["salary"], create: "c", recordScoped: true })).toBe('ftg access set user --field salary --create "c" --record-scoped');
  });
});
