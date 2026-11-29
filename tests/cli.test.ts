import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { equivalentCommand, runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { sketchForm } from "../src/cli/gen/ascii";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset, layoutPresets } from "../src/cli/gen/layouts";
import { buildResource, listOperations } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { CliError } from "../src/cli/util/output";
import { normalizeTypedPath } from "../src/cli/util/paths";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const spec = "openapi/core-api.yaml";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
/** Action per file, keyed by path relative to the project root. */
const actions = (result: Record<string, unknown>) =>
  Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));

const ENTITY = "src/entities/user";
const MODEL_GEN = `${ENTITY}/model/user.model.gen.ts`;
const MODEL = `${ENTITY}/model/user.model.ts`;
const SOURCE = `${ENTITY}/model/user.source.json`;
const CREATE = "src/features/create-user";
const CREATE_FORM = `${CREATE}/model/create-user.form.ts`;
const CREATE_API_GEN = `${CREATE}/api/create-user.api.gen.ts`;
const CREATE_API = `${CREATE}/api/create-user.api.ts`;
const UPDATE_API_GEN = "src/features/update-user/api/update-user.api.gen.ts";
const UPDATE_FORM = "src/features/update-user/model/update-user.form.ts";
const CATALOG = "src/messages/en.json";

async function problem(run: Promise<unknown>): Promise<CliError["problem"] & { exitCode: number }> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return { ...error.problem, exitCode: error.exitCode };
    throw error;
  }
  throw new Error("expected the command to fail");
}

describe("typed and dragged paths", () => {
  it.each([
    [`& 'C:\\My Specs\\api.json'`, "win32", "C:\\My Specs\\api.json"],
    [`"C:\\My Specs\\api.json"`, "win32", "C:\\My Specs\\api.json"],
    ["C:\\My` Specs\\api.json", "win32", "C:\\My Specs\\api.json"],
    ["C:\\specs\\api.json", "linux", "C:\\specs\\api.json"],
    ["/home/me/My\\ Specs/api.json", "linux", "/home/me/My Specs/api.json"],
    ["'/home/me/My Specs/api.json'", "linux", "/home/me/My Specs/api.json"],
    ["'/home/me/it'\\''s/api.json'", "linux", "/home/me/it's/api.json"],
    ["  openapi/core.yaml  ", "linux", "openapi/core.yaml"],
  ])("%s on %s", (input, platform, expected) => {
    expect(normalizeTypedPath(input, platform as NodeJS.Platform)).toBe(expected);
  });
});

describe("reading the spec", () => {
  it("maps methods to what ftg builds", async () => {
    const operations = listOperations(await loadSpec(exampleSpec, repoRoot));
    expect(Object.fromEntries(operations.map((operation) => [operation.operationId, operation.target]))).toEqual({
      listUsers: "table",
      createUser: "create-form",
      getUser: "none",
      updateUser: "edit-form",
      deleteUser: "row-action",
    });
    expect(new Set(operations.map((operation) => operation.tag))).toEqual(new Set(["User"]));
  });

  it("builds read and write shapes, pairs relations and proposes transforms", async () => {
    const ir = buildResource(await loadSpec(exampleSpec, repoRoot), "User", ["createUser", "updateUser"], "core");
    const create = ir.operations.createUser;
    const update = ir.operations.updateUser;
    expect(create?.write.fields.phone).toMatchObject({ type: "string", required: false, nullable: true });
    expect(create?.write.fields.birthDate?.type).toBe("date");
    expect(create?.write.fields.status).toMatchObject({ type: "enum", values: ["active", "suspended", "archived"] });
    expect(create?.write.fields.countryId?.relation).toEqual({ readField: "country", idKey: "id", labelKey: "name", schema: "CountryRef" });
    // The model is the entity schema only: no endpoints, no request bodies.
    expect(Object.keys(ir.model)).toEqual(["format", "entity", "schema", "fields"]);
    expect(ir.model).toMatchObject({ entity: "user", schema: "User" });
    expect(ir.model.fields.createdAt).toMatchObject({ type: "datetime", readOnly: true });
    expect(ir.model.fields).not.toHaveProperty("countryId");
    // The API contract carries the endpoint and the request body.
    expect(create).toMatchObject({ id: "createUser", api: "core", entity: "user", method: "POST", path: "/users" });
    expect(create?.write.schema).toBe("UserCreate");
    expect(update?.readOperation).toEqual({ operationId: "getUser", path: "/users/{id}" });
    expect(update?.toForm).toContainEqual({ kind: "nestedId", field: "countryId", from: "country", idKey: "id" });
    expect(update?.validationErrorStatus).toEqual([422]);
    expect(ir.unpaired).toEqual({});
    expect(ir.warnings).toEqual([]);
  });

  it("refuses operations that cannot be forms, naming the fix", async () => {
    const loaded = await loadSpec(exampleSpec, repoRoot);
    expect(() => buildResource(loaded, "User", ["listUsers"], "core")).toThrowError(/forms are generated from POST, PUT and PATCH/);
    expect(() => buildResource(loaded, "User", ["nope"], "core")).toThrowError(/no operation "nope"/);
  });

  it("sketches every layout preset", async () => {
    const ir = buildResource(await loadSpec(exampleSpec, repoRoot), "User", ["createUser"], "core");
    for (const preset of layoutPresets) {
      const view = buildFormView(ir, "createUser", preset);
      const sketch = sketchForm(view, ir.operations.createUser?.write.fields ?? {}, preset.title);
      expect(sketch).toContain("First name *");
      const widths = sketch.split("\n").map((line) => Array.from(line).length);
      // A box: every line is the same width.
      expect(new Set(widths).size).toBe(1);
    }
    const wizard = buildFormView(ir, "createUser", findPreset("wizard")!);
    expect(wizard.sections.map((section) => section.id)).toEqual(["main", "details"]);
    expect(wizard.sections[1]?.fields.map((field) => field.name)).toEqual(["phone", "birthDate", "salary"]);
  });
});

describe("ftg init", () => {
  it("fails without shadcn when it cannot ask, naming the flag", async () => {
    const dir = makeProject({ shadcn: false });
    expect(await problem(runInit({ cwd: dir }))).toMatchObject({ code: "MISSING_FLAG", flag: "install-shadcn", exitCode: 2 });
    expect(existsSync(path.join(dir, "ftg.config.ts"))).toBe(false);
  });

  it("aborts when the user declines shadcn, and writes nothing", async () => {
    const dir = makeProject({ shadcn: false });
    const result = await problem(runInit({ cwd: dir, ask: { root: async (suggested) => suggested, shadcn: async () => false } }));
    expect(result).toMatchObject({ code: "SHADCN_REQUIRED", exitCode: 2 });
    expect(existsSync(path.join(dir, "ftg.config.ts"))).toBe(false);
  });

  it("asks only for the components that are missing", async () => {
    const dir = makeProject({ skipComponents: ["tabs", "switch"] });
    const asked: string[][] = [];
    await problem(runInit({ cwd: dir, ask: { root: async (suggested) => suggested, shadcn: async (_what, _command, components) => (asked.push(components), false) } }));
    expect(asked).toEqual([["switch", "tabs"]]);
  });

  it("scaffolds only domain-neutral wiring, and re-running changes nothing", async () => {
    const dir = makeProject();
    const dry = await runInit({ cwd: dir, dryRun: true });
    expect(existsSync(path.join(dir, "ftg.config.ts"))).toBe(false);
    expect(new Set(Object.values(actions(dry)))).toEqual(new Set(["create"]));

    const first = await runInit({ cwd: dir, root: "src/ftg" });
    // (The assistant skill that init also installs has its own tests.)
    expect((first.files as { path: string }[]).map((file) => file.path).filter((file) => !file.startsWith(".claude/"))).toEqual([
      "ftg.config.ts",
      "src/ftg/ftg.ui.ts",
      "src/ftg/apis/core/conventions.ts",
      "src/ftg/registry/index.ts",
      "src/ftg/templates/.gitkeep",
      "src/messages/en.json",
    ]);
    expect(read(dir, "src/ftg/ftg.ui.ts")).toContain('import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";');
    // Domain code goes to features and entities, not under the ftg folder.
    const config = read(dir, "ftg.config.ts");
    expect(config).toContain('paths: { feature: "src/features/{feature}", entity: "src/entities/{entity}" }');
    expect(config).toContain('messages: "src/messages"');

    // The root is asked once: a second run reads it from the config even if a flag says otherwise.
    const second = await runInit({ cwd: dir, root: "elsewhere" });
    expect(second.root).toBe("src/ftg");
    // Nothing is written twice: the wiring is already there, and the skill files are as they were.
    expect(new Set(Object.values(actions(second)))).toEqual(new Set(["exists", "unchanged"]));
  });

  it("takes other feature and entity folders from flags", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir, features: "src/modules", entities: "src/domain/" });
    expect(read(dir, "ftg.config.ts")).toContain('paths: { feature: "src/modules/{feature}", entity: "src/domain/{entity}" }');
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(Object.keys(actions(result))).toEqual(expect.arrayContaining(["src/modules/create-user/model/create-user.form.ts", "src/domain/user/model/user.model.gen.ts"]));
    expect(result.validate).toMatchObject({ ok: true });
  });

  it("points a monorepo root at its apps", async () => {
    const dir = makeProject();
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*"] }));
    expect(await problem(runInit({ cwd: dir }))).toMatchObject({ code: "WORKSPACE_ROOT", exitCode: 2 });
  });
});

describe("ftg generate form", () => {
  it("needs ftg init first", async () => {
    const dir = makeProject();
    expect(await problem(runGenerate({ cwd: dir, from: spec, operations: ["createUser"] }))).toMatchObject({ code: "NO_CONFIG", exitCode: 2 });
  });

  it("puts the form and its api in the feature and the schema-only model in the entity, and passes ftg validate", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });

    const dry = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], dryRun: true });
    expect(dry.ok).toBe(true);
    expect(existsSync(path.join(dir, "src/features"))).toBe(false);
    expect(existsSync(path.join(dir, "src/entities"))).toBe(false);

    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(result.ok).toBe(true);
    expect(actions(result)).toEqual({
      [MODEL_GEN]: "create",
      [MODEL]: "create",
      [`${ENTITY}/index.ts`]: "create",
      [CREATE_FORM]: "create",
      [`${CREATE}/ui/create-user-form.tsx`]: "create",
      [CREATE_API_GEN]: "create",
      [CREATE_API]: "create",
      [`${CREATE}/index.ts`]: "create",
      [CATALOG]: "overwrite",
      [SOURCE]: "create",
    });
    expect(result.validate).toMatchObject({ ok: true, errors: [] });
    // Nothing domain-specific lands in the wiring folder.
    expect(existsSync(path.join(dir, "src/ftg/resources"))).toBe(false);

    const form = read(dir, CREATE_FORM);
    expect(form).toContain("export const createUserForm = defineForm(");
    // The feature imports the entity through the project's alias, like hand-written code.
    expect(form).toContain('import { userModel } from "@/entities/user/model/user.model";');
    expect(form).toContain('import { createUserApi } from "../api/create-user.api";');
    expect(form).toContain("model: userModel,\n  operation: createUserApi,");
    expect(form).toContain('widget: "email"');
    expect(form).toContain('dataSource: "country.options"');

    // The model file is one object that holds only the User schema.
    const model = read(dir, MODEL_GEN);
    expect(model).toContain('export const userModelGen = defineModel({\n  format: 1,\n  entity: "user",\n  schema: "User",\n  fields: {');
    for (const apiWord of ["operations", "method", "path:", "toWrite", "toForm", "UserCreate", '"core"']) expect(model, apiWord).not.toContain(apiWord);

    // Everything about the endpoint lives in the feature's api folder.
    const api = read(dir, CREATE_API_GEN);
    expect(api).toContain("export const createUserApiGen = defineOperation({");
    for (const part of ['id: "createUser"', 'api: "core"', 'entity: "user"', 'method: "POST"', 'path: "/users"', 'schema: "UserCreate"', "toWrite: [", "validationErrorStatus: [422]"]) expect(api, part).toContain(part);
    expect(read(dir, CREATE_API)).toContain("export const createUserApi = extendOperation(createUserApiGen, {});");

    const component = read(dir, `${CREATE}/ui/create-user-form.tsx`);
    expect(component).toContain('"use client";');
    expect(component).toContain('import { createUserForm } from "../model/create-user.form";');
    expect(component).toContain("export function CreateUserForm(props: Omit<FtgFormProps, \"form\">)");
    expect(read(dir, `${CREATE}/index.ts`)).toBe('export { CreateUserForm } from "./ui/create-user-form";\nexport { createUserForm } from "./model/create-user.form";\n');
    expect(read(dir, `${ENTITY}/index.ts`)).toBe('export { userModel } from "./model/user.model";\n');

    expect(JSON.parse(read(dir, CATALOG))).toMatchObject({ "user.field.firstName": "First name", "user.enum.status.active": "Active", "user.create.submit": "Create user" });
    const source = JSON.parse(read(dir, SOURCE));
    expect(source.operations.createUser).toEqual({ kind: "create", method: "POST", path: "/users", feature: "create-user", form: CREATE_FORM, layout: "two-column" });
    expect(source.spec).toMatchObject({ source: spec, version: "1.4.0" });
    expect(Object.keys(source.files)).toEqual(expect.arrayContaining([MODEL_GEN, CREATE_FORM, CREATE_API_GEN]));

    const validation = await runValidate({ cwd: dir });
    expect(validation.ok).toBe(true);
    expect(validation.checked).toEqual({ entities: 1, models: 1, operations: 1, forms: 1, tables: 0, access: 0, templates: 0 });
    // The relation needs a data source the project has not registered yet: reported, not fatal.
    expect(validation.warnings.map((warning) => warning.code)).toEqual(["DATA_SOURCE_UNREGISTERED"]);
  });

  it("uses a relative import when the project has no alias", async () => {
    const dir = makeProject();
    writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: {} }));
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(read(dir, CREATE_FORM)).toContain('import { userModel } from "../../../entities/user/model/user.model";');
    expect(result.validate).toMatchObject({ ok: true });
  });

  it("lets each form go to a feature you name, one form per feature", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], features: { createUser: "register-user", updateUser: "edit-profile" } });
    expect(result.ok).toBe(true);
    expect(read(dir, "src/features/register-user/model/register-user.form.ts")).toContain("export const registerUserForm");
    expect(read(dir, "src/features/edit-profile/ui/edit-profile-form.tsx")).toContain("export function EditProfileForm");
    expect(read(dir, "src/features/edit-profile/api/edit-profile.api.gen.ts")).toContain("export const editProfileApiGen = defineOperation({");
    // Both features share the one model in the entity.
    expect(read(dir, "src/features/edit-profile/model/edit-profile.form.ts")).toContain('from "@/entities/user/model/user.model"');

    // The feature is remembered: regenerating without the flag goes to the same place.
    const again = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(actions(again)["src/features/register-user/model/register-user.form.ts"]).toBe("unchanged");
    expect(existsSync(path.join(dir, CREATE))).toBe(false);

    expect(await problem(runGenerate({ cwd: dir, from: spec, operations: ["createUser"], features: { createUser: "edit-profile" } }))).toMatchObject({ code: "FEATURE_TAKEN", exitCode: 2 });
    expect(await problem(runGenerate({ cwd: dir, from: spec, operations: ["createUser"], features: { createUser: "Create User" } }))).toMatchObject({ code: "BAD_NAME", exitCode: 2 });
  });

  it("leaves an existing feature index alone and says what to add", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    mkdirSync(path.join(dir, CREATE), { recursive: true });
    writeFileSync(path.join(dir, CREATE, "index.ts"), "export const mine = 1;\n");
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(read(dir, `${CREATE}/index.ts`)).toBe("export const mine = 1;\n");
    expect((result.warnings as { code: string; fix: string }[]).filter((warning) => warning.code === "INDEX_EXPORT_MISSING")).toEqual([
      expect.objectContaining({ fix: 'Add this line to it: export { CreateUserForm } from "./ui/create-user-form";' }),
    ]);
  });

  it("is deterministic and idempotent", async () => {
    const [a, b] = [makeProject(), makeProject()];
    for (const dir of [a, b]) {
      await runInit({ cwd: dir });
      await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], layouts: { "*": "sections" } });
    }
    for (const file of [MODEL_GEN, CREATE_FORM, CREATE_API_GEN, UPDATE_FORM, UPDATE_API_GEN, SOURCE]) expect(read(a, file)).toBe(read(b, file));
    const again = await runGenerate({ cwd: a, from: spec, operations: ["createUser", "updateUser"] });
    expect(new Set(Object.values(actions(again)))).toEqual(new Set(["unchanged", "exists"]));
  });

  it("adding another form later leaves the shared model and the first feature untouched", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["updateUser"], layouts: { updateUser: "tabs" } });
    // Both operations describe the same User schema, so the model does not change.
    expect(actions(result)).toMatchObject({ [MODEL_GEN]: "unchanged", [MODEL]: "exists", [`${ENTITY}/index.ts`]: "exists", [UPDATE_FORM]: "create", [UPDATE_API_GEN]: "create" });
    expect(Object.keys(actions(result)).filter((file) => file.startsWith(CREATE))).toEqual([]);
    const api = read(dir, UPDATE_API_GEN);
    expect(api).toContain('readOperation: { operationId: "getUser", path: "/users/{id}" }');
    expect(api).toContain('{ kind: "nestedId", field: "countryId", from: "country", idKey: "id" }');
    const source = JSON.parse(read(dir, SOURCE));
    expect(Object.keys(source.operations)).toEqual(["createUser", "updateUser"]);
    expect((await runValidate({ cwd: dir })).checked).toEqual({ entities: 1, models: 1, operations: 2, forms: 2, tables: 0, access: 0, templates: 0 });
  });

  it("replaces an untouched file silently and never a hand-edited one without a decision", async () => {
    const dir = makeProject();
    const formPath = path.join(dir, CREATE_FORM);
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });

    // Untouched: a new layout simply replaces it.
    const relayout = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "wizard" } });
    expect(actions(relayout)[CREATE_FORM]).toBe("overwrite");

    // Edited by hand: no flag and nobody to ask is a config error that names the flag.
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace('"First name"', '"Given name"'));
    const blocked = await problem(runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "single" } }));
    expect(blocked).toMatchObject({ code: "MISSING_FLAG", flag: "on-conflict", exitCode: 2 });
    expect(readFileSync(formPath, "utf8")).toContain("Given name");

    const kept = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "single" }, onConflict: "keep" });
    expect(actions(kept)[CREATE_FORM]).toBe("keep");
    expect(readFileSync(formPath, "utf8")).toContain("Given name");

    const beside = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "single" }, onConflict: "new" });
    expect(actions(beside)[`${CREATE_FORM}.new`]).toBe("new");
    expect(readFileSync(`${formPath}.new`, "utf8")).toContain('preset: "single"');
    expect(readFileSync(formPath, "utf8")).toContain("Given name");

    // Asked in a terminal: the answer decides.
    const asked: string[] = [];
    const replaced = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "single" }, resolveConflict: async (item) => (asked.push(item.rel), "replace") });
    expect(asked).toEqual([CREATE_FORM]);
    expect(actions(replaced)[CREATE_FORM]).toBe("replace");
    expect(readFileSync(formPath, "utf8")).not.toContain("Given name");

    // Replaced means tracked again: the next run sees an untouched file.
    const after = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], layouts: { "*": "single" } });
    expect(actions(after)[CREATE_FORM]).toBe("unchanged");
  });

  it("never rewrites the component or a reworded message", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    const catalogPath = path.join(dir, CATALOG);
    const componentPath = path.join(dir, CREATE, "ui/create-user-form.tsx");
    writeFileSync(catalogPath, readFileSync(catalogPath, "utf8").replace('"First name"', '"Given name"'));
    appendFileSync(componentPath, "// my change\n");
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], layouts: { "*": "tabs" } });
    expect(JSON.parse(readFileSync(catalogPath, "utf8"))["user.field.firstName"]).toBe("Given name");
    expect(actions(result)[`${CREATE}/ui/create-user-form.tsx`]).toBe("exists");
    expect(readFileSync(componentPath, "utf8")).toContain("// my change");
  });

  it("prints the equivalent one-line command", () => {
    expect(equivalentCommand({ from: spec, operations: ["createUser", "updateUser"], layouts: { createUser: "tabs", updateUser: "tabs" }, features: { createUser: "create-user", updateUser: "update-user" } })).toBe(
      "ftg generate form --from openapi/core-api.yaml --operation createUser,updateUser --layout tabs",
    );
    expect(
      equivalentCommand({ from: "my specs/api.yaml", operations: ["createUser", "updateUser"], layouts: { createUser: "tabs", updateUser: "single" }, features: { createUser: "register-user", updateUser: "update-user" }, onConflict: "keep" }),
    ).toBe('ftg generate form --from "my specs/api.yaml" --operation createUser,updateUser --feature createUser=register-user --layout createUser=tabs,updateUser=single --on-conflict keep');
  });
});

describe("ftg validate", () => {
  it("reports each problem with a fix", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    const formPath = path.join(dir, CREATE_FORM);
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace('widget: "email"', 'widget: "emial"').replace('name: "lastName"', 'name: "lastNam"'));
    appendFileSync(path.join(dir, MODEL_GEN), "// hand edit\n");

    const result = await runValidate({ cwd: dir });
    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => error.code).sort()).toEqual(["FIELD_MISSING", "FIELD_UNKNOWN", "GEN_EDITED", "WIDGET_UNKNOWN"]);
    expect(result.errors.every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
    expect(result.errors.find((error) => error.code === "GEN_EDITED")?.file).toBe(MODEL_GEN);

    // A generated api file is protected the same way.
    appendFileSync(path.join(dir, CREATE_API_GEN), "// hand edit\n");
    const again = await runValidate({ cwd: dir });
    expect(again.errors.filter((error) => error.code === "GEN_EDITED").map((error) => error.file)).toEqual([MODEL_GEN, CREATE_API_GEN]);
  });

  it("rejects functions inside schemas", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    const formPath = path.join(dir, CREATE_FORM);
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace("rules: [],", "rules: [], onChange: () => {},"));
    const result = await runValidate({ cwd: dir });
    expect(result.errors.map((error) => error.code)).toEqual(["NOT_SERIALIZABLE"]);
  });

  it("ignores hand-written files that share the folders, and notices a moved form", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    // A feature's own types and an entity rule, as in a hand-built feature.
    mkdirSync(path.join(dir, "src/features/cancel-booking/model"), { recursive: true });
    writeFileSync(path.join(dir, "src/features/cancel-booking/model/cancel-booking.model.ts"), "export const reasons = { late: 1 };\nexport const canCancel = () => true;\n");
    writeFileSync(path.join(dir, ENTITY, "model/can-edit-user.ts"), "export const canEditUser = () => true;\n");
    const clean = await runValidate({ cwd: dir });
    expect(clean).toMatchObject({ ok: true, checked: { entities: 1, models: 1, operations: 1, forms: 1, tables: 0, access: 0 } });

    renameSync(path.join(dir, CREATE), path.join(dir, "src/features/register-user"));
    const moved = await runValidate({ cwd: dir });
    expect(moved.ok).toBe(true);
    expect(moved.warnings.map((warning) => warning.code)).toContain("FORM_FILE_MISSING");
  });

  it("accepts widgets and data sources the project registered", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    const formPath = path.join(dir, CREATE_FORM);
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace('widget: "date"', 'widget: "acme-date"'));
    expect((await runValidate({ cwd: dir })).errors.map((error) => error.code)).toEqual(["WIDGET_UNKNOWN"]);

    const configPath = path.join(dir, "ftg.config.ts");
    writeFileSync(configPath, readFileSync(configPath, "utf8").replace("widgets: [], dataSources: []", 'widgets: ["acme-date"], dataSources: ["country.options"]'));
    const result = await runValidate({ cwd: dir });
    expect(result).toMatchObject({ ok: true, errors: [], warnings: [] });
  });
});
