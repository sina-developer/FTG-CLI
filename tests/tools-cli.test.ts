// The commands that look at a project as a whole: who may do what (and what nobody has said
// anything about), whether everything is in place, what changed in the API, and a monorepo that
// keeps its entities in a shared package.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runAccessInventory, runAccessList, runAccessRemove, runAccessSet, type Surface } from "../src/cli/actions/access";
import { fieldChanges, runApiDiff, shapeChanges, type ApiChange } from "../src/cli/actions/api-diff";
import { runDoctor, type Check } from "../src/cli/actions/doctor";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { CliError } from "../src/cli/util/output";
import type { FieldDef } from "../src/core";
import { makeProject, repoRoot } from "./helpers";

const blogSpec = path.join(repoRoot, "examples", "blog-api.yaml");
const spec = "openapi/blog-api.yaml";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const edit = (file: string, change: (text: string) => string) => {
  const before = readFileSync(file, "utf8");
  const after = change(before);
  if (after === before) throw new Error(`nothing changed in ${file}`);
  writeFileSync(file, after);
};

async function blog(options: Parameters<typeof makeProject>[0] = { tables: true }) {
  const dir = makeProject(options);
  cpSync(blogSpec, path.join(dir, "openapi", "blog-api.yaml"));
  await runInit({ cwd: dir });
  await runGenerate({ cwd: dir, from: spec, operations: ["createPost", "updatePost"], tables: options.tables ? ["listPosts"] : [], tests: false });
  return dir;
}

describe("who may do what", () => {
  it("can be said for a section of a form, a named part of a table, and what is open to everyone", async () => {
    const dir = await blog();
    const listed = await runAccessList({ cwd: dir, entity: "post" });
    expect((listed.entities as { available: { sections: string[]; slots: string[] } }[])[0]?.available).toMatchObject({ sections: ["main"], slots: [] });

    const set = await runAccessSet({ cwd: dir, entity: "post", changes: [{ target: "sections", ids: ["main", "updatePost:main"], view: "{entity}.{section}.view" }, { target: "slots", ids: ["history"], view: "post.history" }, { target: "public", names: ["listPosts", "create"] }] });
    expect(set.access).toMatchObject({ sections: { main: { key: "post.main.view" }, "updatePost:main": { key: "post.main.view" } }, slots: { history: { key: "post.history" } }, public: ["listPosts", "create"] });
    // No table has a part of that name yet: said, not refused.
    expect(codes(set.warnings)).toContain("ACCESS_SLOT_UNUSED");
    expect(set.rules).toEqual(expect.arrayContaining(["section main: needs post.main.view to be seen", "slot history: needs post.history", "public: listPosts, create"]));
    expect(read(dir, "src/entities/post/model/post.access.ts")).toContain('sections: { main: { key: "post.main.view" }');

    const unknown = await runAccessSet({ cwd: dir, entity: "post", changes: [{ target: "sections", ids: ["billing"], view: "x" }] }).catch((error: unknown) => error);
    expect((unknown as CliError).problem).toMatchObject({ code: "SECTION_UNKNOWN", fix: expect.stringContaining("main") });
    // A rule for a section no form has protects nothing: ftg validate says so.
    edit(path.join(dir, "src/entities/post/model/post.access.ts"), (text) => text.replace('"updatePost:main"', '"updatePost:money"'));
    expect((await runValidate({ cwd: dir })).errors).toContainEqual(expect.objectContaining({ code: "ACCESS_SECTION_UNKNOWN", section: "updatePost:money" }));

    const removed = await runAccessRemove({ cwd: dir, entity: "post", remove: { sections: ["main", "updatePost:money"], slots: ["history"], public: ["*"] } });
    expect(removed.access).toBeNull();
    expect(existsSync(path.join(dir, "src/entities/post/model/post.access.ts"))).toBe(false);
  }, 60000);

  it("is listed place by place, with what nothing has been said about", async () => {
    const dir = await blog();
    const open = await runAccessInventory({ cwd: dir });
    const surfaces = open.surfaces as Surface[];
    const find = (kind: string, name: string) => surfaces.find((surface) => surface.kind === kind && surface.name === name);
    expect(find("entity", "post")).toMatchObject({ status: "open", requirement: null });
    expect(find("form", "createPost")).toMatchObject({ status: "open" });
    expect(find("table", "listPosts")).toMatchObject({ status: "open" });
    expect(find("endpoint", "deletePost")).toMatchObject({ status: "open" });
    expect(find("section", "createPost:main")).toBeTruthy();
    expect(find("field", "title")).toMatchObject({ status: "open" });
    expect(find("action", "delete")).toMatchObject({ status: "open" });
    expect(find("action", "create")).toBeTruthy();
    expect(open.strict).toBe(false);
    expect((open.undeclared as { name: string }[]).map((entry) => entry.name)).toEqual(expect.arrayContaining(["createPost", "updatePost", "listPosts", "deletePost", "delete", "export"].filter((name) => find("action", name) || find("form", name) || find("table", name) || find("endpoint", name))));
    expect(open.summary).toMatchObject({ total: surfaces.length, limited: 0 });

    await runAccessSet({ cwd: dir, entity: "post", changes: [{ target: "entity", view: "post.view" }, { target: "operations", ids: ["updatePost"], require: "post.update" }, { target: "fields", names: ["slug"], view: "post.slug.view", edit: "post.slug.edit" }, { target: "actions", ids: ["delete"], require: "post.delete" }, { target: "public", names: ["create"] }] });
    const limited = (await runAccessInventory({ cwd: dir, entity: "post" })).surfaces as Surface[];
    const state = (kind: string, name: string) => limited.find((surface) => surface.kind === kind && surface.name === name);
    expect(state("entity", "post")).toMatchObject({ status: "limited", requirement: "post.view" });
    expect(state("form", "updatePost")).toMatchObject({ status: "limited", requirement: "post.update" });
    // No rule of its own, but nobody gets here without the entity's.
    expect(state("form", "createPost")).toMatchObject({ status: "inherited" });
    expect(state("field", "slug")).toMatchObject({ status: "limited", requirement: "see: post.slug.view; change: post.slug.edit" });
    expect(state("field", "title")).toMatchObject({ status: "inherited" });
    expect(state("action", "delete")).toMatchObject({ status: "limited", requirement: "post.delete" });
    expect(state("action", "create")).toMatchObject({ status: "public" });
  }, 60000);

  it("must be said for every form, table and action once the project is strict", async () => {
    const dir = await blog();
    expect((await runValidate({ cwd: dir })).ok).toBe(true);
    edit(path.join(dir, "ftg.config.ts"), (text) => text.replace('root: "src/ftg",', 'root: "src/ftg",\n  access: { strict: true },'));
    const strict = await runValidate({ cwd: dir });
    expect(strict.ok).toBe(false);
    const undeclared = (strict.errors as { code: string; message: string; fix: string }[]).filter((error) => error.code === "ACCESS_UNDECLARED");
    expect(undeclared.map((error) => error.message)).toEqual(expect.arrayContaining(['Strict mode: the form "createPost" of "post" does not say who may use it.', 'Strict mode: the table "listPosts" of "post" does not say who may use it.', 'Strict mode: the row action "delete" of "post" does not say who may use it.']));
    expect(undeclared[0]?.fix).toContain("ftg access set post --operation createPost --require");
    expect(undeclared[0]?.fix).toContain("ftg access set post --public createPost");
    expect((await runAccessInventory({ cwd: dir })).strict).toBe(true);

    // The entity's own rule covers its forms and tables; each action is limited or called public.
    const actions = ((await runAccessList({ cwd: dir, entity: "post" })).entities as { available: { actions: string[] } }[])[0]?.available.actions ?? [];
    await runAccessSet({ cwd: dir, entity: "post", changes: [{ target: "entity", view: "post.view" }, { target: "actions", ids: ["delete"], require: "post.delete" }, { target: "public", names: actions.filter((name) => name !== "delete") }] });
    const after = await runValidate({ cwd: dir });
    expect(codes(after.errors)).not.toContain("ACCESS_UNDECLARED");
    expect(after.ok).toBe(true);
  }, 90000);
});

describe("ftg doctor", () => {
  const byId = (result: Record<string, unknown>) => Object.fromEntries((result.checks as Check[]).map((check) => [check.id, check]));

  it("stops at a project that was never set up, saying how to start", async () => {
    const result = await runDoctor({ cwd: makeProject() });
    expect(result).toMatchObject({ ok: false, exitCode: 1 });
    expect(result.checks).toEqual([expect.objectContaining({ id: "config", status: "fail", fix: "Run `ftg init`." })]);
  });

  it("names what is missing, each with its fix, and passes once it is there", async () => {
    const dir = await blog();
    const first = byId(await runDoctor({ cwd: dir }));
    expect(first.config).toMatchObject({ status: "ok" });
    // The fixture depends on react only.
    expect(first.package).toMatchObject({ status: "fail", fix: expect.stringContaining("npm i") });
    expect(first.peers).toMatchObject({ status: "fail", fix: expect.stringContaining("@tanstack/react-table") });
    expect(first["ui-file"]).toMatchObject({ status: "ok" });
    expect(first["ui-kit"]).toMatchObject({ status: "ok" });
    expect(first.styles).toMatchObject({ status: "warn" });
    expect(first.spec).toMatchObject({ status: "ok" });
    // The generated choices exist, and nothing imports them yet.
    expect(first.options).toMatchObject({ status: "warn", fix: expect.stringContaining("options={options}") });
    expect(first.tests).toMatchObject({ status: "warn" });
    expect(first.preview).toMatchObject({ status: "warn" });
    expect(first.skill).toMatchObject({ status: "ok" });
    expect(first.validate?.status).not.toBe("fail");

    // Put right what a project can put right without installing anything.
    const pkg = path.join(dir, "package.json");
    writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(pkg, "utf8")), dependencies: { react: "^19.0.0", ftg: "*", "react-hook-form": "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" } }));
    mkdirSync(path.join(dir, "src", "app"), { recursive: true });
    writeFileSync(path.join(dir, "src", "app", "globals.css"), '@import "tailwindcss";\n');
    writeFileSync(path.join(dir, "src", "app", "providers.tsx"), 'import { options } from "@/ftg/options.gen";\nexport const all = options;\n');
    const second = byId(await runDoctor({ cwd: dir }));
    expect(second.package).toMatchObject({ status: "ok" });
    expect(second.peers).toMatchObject({ status: "ok" });
    expect(second.options).toMatchObject({ status: "ok" });
    // The stylesheet is there now, without the line that lets Tailwind see the engines' classes.
    expect(second.styles).toMatchObject({ status: "fail", fix: expect.stringContaining('@import "ftg/styles.css";') });
    await runInit({ cwd: dir });
    expect(byId(await runDoctor({ cwd: dir })).styles).toMatchObject({ status: "ok" });
  }, 90000);

  it("notices a spec that moved on, access rules nobody applies, and a table without its components", async () => {
    const dir = await blog();
    edit(path.join(dir, "openapi", "blog-api.yaml"), (text) => text.replace("title: { type: string, maxLength: 160 }", "title: { type: string, maxLength: 200 }"));
    await runAccessSet({ cwd: dir, entity: "post", changes: [{ target: "entity", view: "post.view" }] });
    edit(path.join(dir, "src/ftg/ftg.ui.ts"), (text) => text.replace(/TableRow/g, "TableLine"));
    const checks = byId(await runDoctor({ cwd: dir }));
    expect(checks["spec:post"]).toMatchObject({ status: "warn", fix: expect.stringContaining("ftg api diff post") });
    expect(checks.access).toMatchObject({ status: "fail", fix: expect.stringContaining("<FtgProvider access={access}") });
    expect(checks["ui-file"]).toMatchObject({ status: "fail" });
  }, 90000);
});

describe("ftg api diff", () => {
  const field = (def: Partial<FieldDef>): FieldDef => ({ type: "string", required: false, ...def });

  it("tells a change that breaks what is generated from one that does not", () => {
    expect(fieldChanges(field({}), field({}))).toEqual([]);
    expect(fieldChanges(field({}), field({ type: "integer" }))).toEqual([{ text: "type string → integer", breaking: true }]);
    expect(fieldChanges(field({}), field({ required: true }))).toEqual([{ text: "now required", breaking: true }]);
    expect(fieldChanges(field({ required: true }), field({}))).toEqual([{ text: "no longer required", breaking: false }]);
    expect(fieldChanges(field({ maxLength: 100 }), field({ maxLength: 50 }))).toEqual([{ text: "maxLength 100 → 50", breaking: true }]);
    expect(fieldChanges(field({ maxLength: 50 }), field({ maxLength: 100 }))).toEqual([{ text: "maxLength 50 → 100", breaking: false }]);
    expect(fieldChanges(field({ type: "enum", values: ["a", "b"] }), field({ type: "enum", values: ["b", "c"] }))).toEqual([{ text: "choices removed: a", breaking: true }, { text: "choices added: c", breaking: false }]);
    // Inside an object or the items of a list, too.
    expect(fieldChanges(field({ type: "object", fields: { city: field({}) } }), field({ type: "object", fields: { town: field({ required: true }) } })).map((change) => change.text)).toEqual(["town: added (string, required)", "city: removed"]);
    // A new required field breaks a request, not something that is only read.
    expect(shapeChanges({}, { code: field({ required: true }) }).map((change) => change.breaking)).toEqual([true]);
    expect(shapeChanges({}, { code: field({ required: true }) }, false).map((change) => change.breaking)).toEqual([false]);
  });

  it("is quiet when nothing changed, and lists what did, endpoint by endpoint", async () => {
    const dir = await blog();
    const same = await runApiDiff({ cwd: dir, exitCode: true });
    expect(same).toMatchObject({ ok: true, upToDate: true, changes: [], summary: { total: 0, breaking: 0 } });
    expect(same.exitCode).toBeUndefined();

    edit(path.join(dir, "openapi", "blog-api.yaml"), (text) =>
      text
        // In both request bodies: a field that is now needed, one that is gone, a limit that got tighter.
        .replace(/        excerpt: \{ type: string, maxLength: 500 \}\n/g, "")
        .replace(/required: \[title, slug, status, categoryId, authorId\]/, "required: [title, slug, status, categoryId, authorId, language]")
        .replace(/(    PostCreate:[\s\S]*?        title: \{ type: string, maxLength: )160( \})/, "$180$2\n        language: { type: string, maxLength: 5 }")
        // In the list: a filter gone, a sort added.
        .replace("        - { name: tagId, in: query, schema: { type: string, format: uuid } }\n", "")
        .replace("enum: [title, -title, publishedAt, -publishedAt]", "enum: [title, -title, publishedAt, -publishedAt, slug]")
        .replace("enum: [draft, published, archived]", "enum: [draft, published]"),
    );
    const diff = await runApiDiff({ cwd: dir, exitCode: true });
    const changes = diff.changes as ApiChange[];
    const of = (operation: string | undefined, code: string, name?: string) => changes.find((change) => change.operation === operation && change.code === code && (name === undefined || change.field === name));
    expect(diff.upToDate).toBe(false);
    expect(diff.exitCode).toBe(1);
    expect((diff.specs as { changed: boolean }[]).every((entry) => entry.changed)).toBe(true);
    expect(of("createPost", "FIELD_ADDED", "language")).toMatchObject({ where: "form", breaking: true, message: '"language" added (string, required).' });
    expect(of("createPost", "FIELD_REMOVED", "excerpt")).toMatchObject({ breaking: true });
    expect(of("createPost", "FIELD_CHANGED", "title")).toMatchObject({ breaking: true, message: '"title" maxLength 160 → 80.' });
    expect(of("updatePost", "FIELD_REMOVED", "excerpt")).toBeTruthy();
    expect(of("updatePost", "FIELD_ADDED", "language")).toBeUndefined();
    expect(of("createPost", "FIELD_CHANGED", "status")).toMatchObject({ breaking: true, message: '"status" choices removed: archived.' });
    expect(of("listPosts", "FILTER_REMOVED", "tagId")).toMatchObject({ where: "table", breaking: true });
    expect(of("listPosts", "SORT_CHANGED")).toMatchObject({ breaking: false, message: "It can now sort by: slug." });
    // What records look like changed as well.
    expect(of(undefined, "FIELD_REMOVED", "excerpt")).toMatchObject({ where: "entity" });
    expect(diff.summary).toMatchObject({ total: changes.length, breaking: changes.filter((change) => change.breaking).length });

    // One entity only, and an entity nobody generated.
    expect(((await runApiDiff({ cwd: dir, entity: "post" })).changes as ApiChange[]).length).toBe(changes.length);
    expect(((await runApiDiff({ cwd: dir, entity: "nobody" }).catch((error: unknown) => error)) as CliError).problem.code).toBe("ENTITY_NOT_FOUND");
    // Against another file: the spec as it was.
    expect((await runApiDiff({ cwd: dir, from: blogSpec })).upToDate).toBe(true);
  }, 90000);

  it("says so when an endpoint is gone from the spec", async () => {
    const dir = await blog();
    edit(path.join(dir, "openapi", "blog-api.yaml"), (text) => text.replace("operationId: updatePost", "operationId: replacePost"));
    const changes = (await runApiDiff({ cwd: dir })).changes as ApiChange[];
    expect(changes).toContainEqual(expect.objectContaining({ operation: "updatePost", code: "OPERATION_REMOVED", breaking: true }));
  }, 60000);
});

describe("entities in a shared package of a monorepo", () => {
  it("are written there, imported by the package's name, and validated like any other", async () => {
    // apps/web is the project; packages/domain holds the entities.
    const workspace = mkdtempSync(path.join(os.tmpdir(), "ftg-mono-"));
    const dir = path.join(workspace, "apps", "web");
    mkdirSync(dir, { recursive: true });
    cpSync(makeProject(), dir, { recursive: true });
    cpSync(blogSpec, path.join(dir, "openapi", "blog-api.yaml"));
    mkdirSync(path.join(workspace, "packages", "domain", "src"), { recursive: true });
    await runInit({ cwd: dir });
    edit(path.join(dir, "ftg.config.ts"), (text) =>
      text.replace('entity: "src/entities/{entity}"', 'entity: "../../packages/domain/src/entities/{entity}"').replace('root: "src/ftg",', 'root: "src/ftg",\n  imports: { "../../packages/domain/src": "@acme/domain" },'),
    );

    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createPost"], tests: false });
    expect(result.ok).toBe(true);
    const files = (result.files as { path: string }[]).map((file) => file.path);
    expect(files).toEqual(expect.arrayContaining(["../../packages/domain/src/entities/post/model/post.model.gen.ts", "../../packages/domain/src/entities/category/api/category.options.gen.ts", "src/features/create-post/model/create-post.form.ts"]));
    expect(existsSync(path.join(workspace, "packages/domain/src/entities/post/model/post.model.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "src/entities"))).toBe(false);
    // The app imports the shared package by its name, not by climbing out of its own folder.
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toContain('import { postModel } from "@acme/domain/entities/post/model/post.model";');
    expect(read(dir, "src/ftg/options.gen.ts")).toContain('from "@acme/domain/entities/category/api/category.options.gen";');
    // Inside the package files find each other the short way.
    expect(read(workspace, "packages/domain/src/entities/post/model/post.model.ts")).toContain('from "./post.model.gen"');

    const validation = await runValidate({ cwd: dir });
    expect(validation.errors).toEqual([]);
    expect((validation.checked as { models: number; forms: number }).models).toBe(1);
    expect((await runApiDiff({ cwd: dir })).upToDate).toBe(true);
  }, 90000);
});
