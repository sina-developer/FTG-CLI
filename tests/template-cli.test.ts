// The template commands on a real project: making a template from screens that look alike,
// putting it on them, moving them when it changes, and taking one off again. Every step is
// followed by `ftg validate`, which is the gate for anything a person, a generator or an AI wrote.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor, type Check } from "../src/cli/actions/doctor";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { loadSchemas, runTemplateApply, runTemplateDetach, runTemplateExtract, runTemplateList, runTemplateUpgrade, schemaChanges, templateFile } from "../src/cli/actions/template";
import { runValidate } from "../src/cli/actions/validate";
import { loadConfig } from "../src/cli/project/config";
import { CliError } from "../src/cli/util/output";
import type { FormDef, TableDef, TemplateDef } from "../src/core";
import { makeProject, repoRoot } from "./helpers";

const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const schemaOf = async (dir: string, feature: string) => (await loadSchemas(await loadConfig(dir))).find((schema) => schema.feature === feature)?.schema;
const plainJson = (schema: unknown) => {
  const { template: _template, ...rest } = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
  void _template;
  return rest;
};

async function project() {
  const dir = makeProject({ tables: true });
  for (const name of ["blog-api.yaml", "crm-api.yaml"]) cpSync(path.join(repoRoot, "examples", name), path.join(dir, "openapi", name));
  await runInit({ cwd: dir });
  await runGenerate({ cwd: dir, from: "openapi/blog-api.yaml", operations: ["createPost", "updatePost"], tables: ["listPosts"], tests: false });
  await runGenerate({ cwd: dir, from: "openapi/crm-api.yaml", operations: ["createCustomer"], tables: ["listCustomers"], tests: false });
  return dir;
}

describe("ftg template, on forms", () => {
  it("makes a template from two forms, puts it on them, and they draw what they drew", async () => {
    const dir = await project();
    const before = { create: await schemaOf(dir, "create-post"), update: await schemaOf(dir, "update-post") };

    // A dry run writes nothing and says what it would write.
    const tried = await runTemplateExtract({ cwd: dir, features: ["create-post", "update-post"], name: "post-form", dryRun: true });
    expect(tried).toMatchObject({ ok: true, dryRun: true, kind: "form", file: "src/ftg/templates/post-form.template.ts", files: [{ action: "create" }] });
    expect(existsSync(path.join(dir, "src/ftg/templates/post-form.template.ts"))).toBe(false);

    const made = await runTemplateExtract({ cwd: dir, features: ["create-post", "update-post"], name: "post-form", description: "How a post is written." });
    const template = made.template as TemplateDef;
    // The fields both forms have, under the same name and type, are what the template asks for.
    expect(Object.keys(template.versions[1]?.params ?? {})).toEqual(expect.arrayContaining(["title", "slug", "status", "categoryId"]));
    expect(template.versions[1]?.params?.status).toEqual({ kind: "field", type: "enum" });
    const file = read(dir, "src/ftg/templates/post-form.template.ts");
    expect(file).toContain('export const postFormTemplate = defineTemplate({');
    expect(file).toMatch(/versions: \{\n\s+1: \{/);
    expect(file).toBe(templateFile(template, "postFormTemplate"));
    // The screens are untouched, and the command that changes each one is printed.
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toContain("defineForm(");
    expect((made.usages as { command: string }[]).map((usage) => usage.command)).toEqual(["ftg template apply post-form --feature create-post", "ftg template apply post-form --feature update-post"]);
    // A template nothing uses is said, not refused.
    const unused = await runValidate({ cwd: dir });
    expect(unused.errors).toEqual([]);
    expect(codes(unused.warnings)).toContain("TEMPLATE_UNUSED");
    expect(unused.checked).toMatchObject({ templates: 1 });

    // Parameters named like the form's own fields are filled by themselves.
    const applied = await runTemplateApply({ cwd: dir, name: "post-form", features: ["create-post", "update-post"] });
    expect(applied).toMatchObject({ ok: true, version: 1, errors: [], files: [{ path: "src/features/create-post/model/create-post.form.ts", action: "overwrite" }, { path: "src/features/update-post/model/update-post.form.ts", action: "overwrite" }] });
    const screens = applied.screens as { feature: string; params: Record<string, string>; matchedByName: string[]; changes: string[] }[];
    expect(screens[0]?.params).toMatchObject({ title: "title", status: "status" });
    expect(screens[0]?.matchedByName).toContain("title");

    const usage = read(dir, "src/features/create-post/model/create-post.form.ts");
    expect(usage).toContain('import { fromTemplate } from "ftg";');
    expect(usage).toContain('import { postFormTemplate } from "@/ftg/templates/post-form.template";');
    expect(usage).toContain("export const createPostForm = fromTemplate(postFormTemplate, {");
    expect(usage).toMatch(/version: 1,\n\s+id: "post.create",\n\s+model: postModel,\n\s+operation: createPostApi,/);
    expect(usage).toContain('arranged by the "post-form" template (version 1)');
    // The usage keeps its fields, and none of the template's content: no layout, no sections.
    expect(usage).toContain("fields: [");
    expect(usage).not.toContain("sections:");
    expect(usage).not.toContain("layout:");

    // Both forms draw exactly what they drew: same fields, same order, same layout.
    for (const [feature, old] of [["create-post", before.create], ["update-post", before.update]] as const) {
      const now = (await schemaOf(dir, feature)) as FormDef;
      expect(now.template).toEqual({ name: "post-form", version: 1 });
      expect(schemaChanges(old as FormDef, now)).toEqual([]);
      expect(now.sections.flatMap((section) => section.fields)).toEqual((old as FormDef).sections.flatMap((section) => section.fields));
    }
    const valid = await runValidate({ cwd: dir });
    expect(valid.errors).toEqual([]);
    expect(codes(valid.warnings)).not.toContain("TEMPLATE_UNUSED");

    const listed = await runTemplateList({ cwd: dir });
    expect(listed.templates).toMatchObject([{ name: "post-form", kind: "form", versions: [1], latest: 1, description: "How a post is written.", usages: [{ feature: "create-post", version: 1, outdated: false }, { feature: "update-post", version: 1, outdated: false }], unusedVersions: [] }]);
    expect(listed.plain).toMatchObject({ forms: ["create-customer"], tables: ["list-customers", "list-posts"] });
  }, 120000);

  it("refuses a screen that does not fit, names the flag, and writes nothing", async () => {
    const dir = await project();
    writeFileSync(
      path.join(dir, "src/ftg/templates/article.template.ts"),
      `import { defineTemplate } from "ftg";

export const articleTemplate = defineTemplate({
  format: 1,
  kind: "form",
  name: "article",
  versions: {
    1: {
      params: { headline: { kind: "field", type: "string", description: "what a person calls it" }, state: { kind: "field", type: "enum", optional: true } },
      form: {
        layout: { type: "tabs", columns: 2 },
        sections: [
          { id: "top", title: { key: "tpl.article.top", default: "The essentials" }, fields: [{ param: "headline", span: 2 }, { param: "state", widget: "segmented" }] },
          { id: "rest", title: { key: "tpl.article.rest", default: "Details" }, fields: [{ rest: true }] },
        ],
      },
    },
  },
});
`,
    );
    const original = read(dir, "src/features/create-post/model/create-post.form.ts");

    // Nothing is called "headline" here, and nobody can be asked: the error says which flag.
    const missing = await runTemplateApply({ cwd: dir, name: "article", features: ["create-post", "create-customer"] });
    expect(missing.ok).toBe(false);
    expect(missing.files).toEqual([]);
    expect(missing.errors).toContainEqual(expect.objectContaining({ code: "TEMPLATE_PARAM_MISSING", param: "headline", feature: "create-post", fix: expect.stringContaining("--param create-post:headline=<field>") }));
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toBe(original);

    const wrong = await runTemplateApply({ cwd: dir, name: "article", features: ["create-post"], params: ["headline=title", "state=slug"] });
    expect(wrong.errors).toContainEqual(expect.objectContaining({ code: "TEMPLATE_PARAM_TYPE", param: "state", expected: "enum", got: "string", fix: expect.stringContaining("status") }));
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toBe(original);

    for (const [options, code] of [
      [{ name: "nope", features: ["create-post"] }, "TEMPLATE_UNKNOWN"],
      [{ name: "article", features: ["nope"] }, "FEATURE_UNKNOWN"],
      [{ name: "article", features: ["list-posts"] }, "FEATURE_UNKNOWN"],
      [{ name: "article", features: [] }, "MISSING_FLAG"],
      [{ name: "article", features: ["create-post"], params: ["colour=red"] }, "TEMPLATE_PARAM_UNKNOWN"],
      [{ name: "article", features: ["create-post"], version: 4 }, "TEMPLATE_VERSION_UNKNOWN"],
    ] as const) {
      const error = await runTemplateApply({ cwd: dir, ...options, features: [...options.features] } as never).catch((thrown: unknown) => thrown);
      expect((error as CliError).problem?.code, JSON.stringify(options)).toBe(code);
    }

    // One parameter for every screen, another for one screen only; a person can be asked for what is left.
    const asked: string[] = [];
    const applied = await runTemplateApply({
      cwd: dir,
      name: "article",
      features: ["create-post", "create-customer"],
      params: ["create-post:headline=title", "create-post:state=status"],
      ask: async (question) => {
        asked.push(`${question.feature}:${question.param}:${question.candidates.includes("name") ? "name offered" : ""}`);
        return "name";
      },
    });
    expect(applied.ok).toBe(true);
    expect(asked).toEqual(["create-customer:headline:name offered"]);
    const post = (await schemaOf(dir, "create-post")) as FormDef;
    expect(post.layout).toEqual({ type: "tabs", columns: 2 });
    expect(post.sections.map((section) => section.fields.map((field) => field.name))[0]).toEqual(["title", "status"]);
    expect(post.sections[0]?.fields[1]?.widget).toBe("segmented");
    const customer = (await schemaOf(dir, "create-customer")) as FormDef;
    expect(customer.sections[0]?.fields.map((field) => field.name)).toEqual(["name"]);
    // What changes on a screen is said before it is written.
    expect((applied.screens as { changes: string[] }[])[0]?.changes).toEqual(expect.arrayContaining(["~ layout: grid, 2 columns → tabs, 2 columns", '~ field "status" widget: radio → segmented']));
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);

    // A usage that is edited into something that does not fit is caught by validate, with the fix.
    const file = path.join(dir, "src/features/create-post/model/create-post.form.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace('state: "status"', 'state: "slug"'));
    const broken = await runValidate({ cwd: dir });
    expect(broken.errors).toContainEqual(expect.objectContaining({ code: "TEMPLATE_PARAM_TYPE", file: "src/features/create-post/model/create-post.form.ts", param: "state", expected: "enum", got: "string" }));
  }, 120000);

  it("moves screens to a new version one by one, and takes one off its template", async () => {
    const dir = await project();
    await runTemplateExtract({ cwd: dir, features: ["create-post", "update-post"], name: "post-form", params: ["title", "status"] });
    await runTemplateApply({ cwd: dir, name: "post-form", features: ["create-post", "update-post"] });

    // A change that could break a screen is a new version: the old block stays while screens are on it.
    const file = path.join(dir, "src/ftg/templates/post-form.template.ts");
    const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const start = text.indexOf("    1: {");
    const end = text.lastIndexOf("\n  },\n});");
    const block = text.slice(start, end);
    const second = block
      .replace("    1: {", '    2: {\n      changes: "Tabs, and a summary is asked for.",')
      .replace('type: "grid"', 'type: "tabs"')
      .replace("params: {", 'params: { summary: { kind: "field", type: "string" },')
      .replace('{ param: "title"', '{ param: "summary", span: 2 }, { param: "title"');
    expect(second).not.toBe(block);
    writeFileSync(file, `${text.slice(0, end)}\n${second.trimEnd()}${text.slice(end)}`);

    const outdated = await runValidate({ cwd: dir });
    expect(outdated.errors).toEqual([]);
    expect(outdated.warnings).toContainEqual(expect.objectContaining({ code: "TEMPLATE_OUTDATED", template: "post-form", file: "src/features/create-post/model/create-post.form.ts", fix: expect.stringContaining("ftg template upgrade post-form --dry-run") }));
    expect(((await runTemplateList({ cwd: dir })).templates as { usages: { outdated: boolean }[]; versions: number[] }[])[0]).toMatchObject({ versions: [1, 2], usages: [{ outdated: true }, { outdated: true }] });
    const checks = (await runDoctor({ cwd: dir })).checks as Check[];
    expect(checks.find((check) => check.id === "templates")).toMatchObject({ status: "warn" });

    // Version 2 asks for something version 1 did not: a screen that cannot answer stays where it is.
    const blocked = await runTemplateUpgrade({ cwd: dir, name: "post-form" });
    expect(blocked.ok).toBe(false);
    expect(blocked.usages).toMatchObject([{ feature: "create-post", from: 1, to: 2, status: "blocked" }, { feature: "update-post", status: "blocked" }]);
    expect(blocked.errors).toContainEqual(expect.objectContaining({ code: "TEMPLATE_PARAM_MISSING", param: "summary", fix: expect.stringContaining("--param create-post:summary=<value>") }));
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toContain("version: 1,");

    // A dry run shows what would change on each screen and writes nothing.
    const shown = await runTemplateUpgrade({ cwd: dir, name: "post-form", features: ["create-post"], params: ["summary=excerpt"], dryRun: true });
    expect(shown).toMatchObject({ ok: true, dryRun: true, to: 2, changes: "Tabs, and a summary is asked for." });
    expect((shown.usages as { changes: string[] }[])[0]?.changes).toContain("~ layout: grid, 2 columns → tabs, 2 columns");
    expect(read(dir, "src/features/create-post/model/create-post.form.ts")).toContain("version: 1,");

    // One screen moves; the other stays on version 1, and both keep working.
    const moved = await runTemplateUpgrade({ cwd: dir, name: "post-form", features: ["create-post"], params: ["summary=excerpt"] });
    expect(moved).toMatchObject({ ok: true, usages: [{ feature: "create-post", from: 1, to: 2, status: "upgraded" }], unusedVersions: [] });
    const usage = read(dir, "src/features/create-post/model/create-post.form.ts");
    expect(usage).toContain("version: 2,");
    expect(usage).toContain('summary: "excerpt"');
    expect(usage).toContain("(version 2)");
    expect(((await schemaOf(dir, "create-post")) as FormDef).layout.type).toBe("tabs");
    expect(((await schemaOf(dir, "update-post")) as FormDef).layout.type).toBe("grid");
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);

    const rest = await runTemplateUpgrade({ cwd: dir, name: "post-form", params: ["summary=excerpt"] });
    expect(rest.usages).toMatchObject([{ feature: "create-post", status: "current" }, { feature: "update-post", status: "upgraded" }]);
    // Nobody is on version 1 now: its block can go.
    expect(rest.unusedVersions).toEqual([1]);
    expect(codes((await runValidate({ cwd: dir })).warnings)).not.toContain("TEMPLATE_OUTDATED");

    // Off the template: a form of its own that draws exactly what it drew.
    const onTemplate = await schemaOf(dir, "update-post");
    const detached = await runTemplateDetach({ cwd: dir, features: ["update-post", "create-customer"] });
    expect(detached.screens).toMatchObject([{ feature: "update-post", status: "detached", template: "post-form", version: 2 }, { feature: "create-customer", status: "plain" }]);
    const plain = read(dir, "src/features/update-post/model/update-post.form.ts");
    expect(plain).toContain('import { defineForm } from "ftg";');
    expect(plain).not.toContain("post-form.template");
    expect(plain).not.toContain("fromTemplate");
    expect(plain).toContain("export const updatePostForm = defineForm({");
    expect(plain).toContain("operation: updatePostApi,");
    const now = await schemaOf(dir, "update-post");
    expect(plainJson(now)).toEqual(plainJson(onTemplate));
    expect((now as FormDef).template).toBeUndefined();
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);
  }, 180000);
});

describe("ftg template, on tables", () => {
  it("turns what two lists share into a template, with their routes as parameters", async () => {
    const dir = await project();
    const before = { posts: (await schemaOf(dir, "list-posts")) as TableDef, customers: (await schemaOf(dir, "list-customers")) as TableDef };

    const mixed = await runTemplateExtract({ cwd: dir, features: ["list-posts", "create-post"], name: "mixed" }).catch((error: unknown) => error);
    expect((mixed as CliError).problem.code).toBe("TEMPLATE_KIND");

    const made = await runTemplateExtract({ cwd: dir, features: ["list-posts", "list-customers"], name: "crud-list" });
    expect(made).toMatchObject({ ok: true, kind: "table", export: "crudListTemplate" });
    const template = made.template as TemplateDef & { kind: "table" };
    const body = template.versions[1]?.table;
    // Tools both lists have are in the template; a route that differs is a parameter each list fills.
    expect(body?.features?.map((feature) => (feature as { name: string }).name)).toEqual(expect.arrayContaining(["search", "pagination", "create"]));
    expect(template.versions[1]?.params).toMatchObject({ createTo: { kind: "value", type: "string" }, editTo: { kind: "value", type: "string" } });
    expect(body?.features?.find((feature) => (feature as { name: string }).name === "create")).toEqual({ name: "create", options: { to: { param: "createTo" } } });
    expect(body?.rowActions?.find((action) => (action as { id: string }).id === "edit")).toMatchObject({ kind: "navigate", to: { param: "editTo" } });
    expect(body).toMatchObject({ pageSize: 20, density: "comfortable" });
    // Customers cannot be deleted through their API. Deleting is still what the lists share: the template has it, and the customers list will not take it.
    expect(body?.rowActions?.map((action) => (action as { id: string }).id)).toEqual(["edit", "delete"]);
    expect(made.notes).toContainEqual(expect.stringContaining('Row action "delete" is in the template; list-customers will not get it'));
    // Technical columns hidden everywhere (the id) are not something a screen is asked for.
    expect(Object.keys(template.versions[1]?.params ?? {})).not.toContain("id");
    const usages = made.usages as { feature: string; params: Record<string, string>; command: string }[];
    expect(usages[0]).toMatchObject({ feature: "list-posts", params: { createTo: "/posts/new", editTo: "/posts/{id}/edit" } });
    expect(usages[1]?.command).toContain("ftg template apply crud-list --feature list-customers --param createTo=/customers/new");

    // The commands it prints are the commands that work.
    for (const usage of usages) {
      const params = Object.entries(usage.params).filter(([name, value]) => name !== value).map(([name, value]) => `${usage.feature}:${name}=${value}`);
      const applied = await runTemplateApply({ cwd: dir, name: "crud-list", features: [usage.feature], params });
      expect(applied.errors).toEqual([]);
    }
    const file = read(dir, "src/features/list-posts/model/list-posts.table.ts");
    expect(file).toContain("export const listPostsTable = fromTemplate(crudListTemplate, {");
    expect(file).toContain("query: listPostsApi,");
    expect(file).not.toContain("features:");
    expect(file).not.toContain("rowActions:");

    for (const [feature, old] of [["list-posts", before.posts], ["list-customers", before.customers]] as const) {
      const now = (await schemaOf(dir, feature)) as TableDef;
      expect(now.features.map((entry) => entry.name)).toEqual(expect.arrayContaining(["search", "pagination", "create"]));
      expect(now.rowActions.find((action) => action.id === "edit")?.to).toBe(old.rowActions.find((action) => action.id === "edit")?.to);
      expect(now.columns.map((column) => column.name).sort()).toEqual(old.columns.map((column) => column.name).sort());
      expect(now.filters).toEqual(old.filters);
      // Each list keeps the tools and actions it had: nothing appears that its API cannot do, nothing it had is gone.
      expect(now.rowActions.map((action) => action.id)).toEqual(old.rowActions.map((action) => action.id));
      expect(now.features.map((entry) => entry.name).sort()).toEqual(old.features.map((entry) => entry.name).sort());
    }
    const valid = await runValidate({ cwd: dir });
    expect(valid.errors).toEqual([]);

    // A template that names something ftg does not know is caught in the template file itself.
    const templatePath = path.join(dir, "src/ftg/templates/crud-list.template.ts");
    writeFileSync(templatePath, readFileSync(templatePath, "utf8").replace('{ name: "search" }', '{ name: "teleport" }'));
    expect((await runValidate({ cwd: dir })).errors).toContainEqual(expect.objectContaining({ code: "TABLE_FEATURE_UNKNOWN", file: "src/ftg/templates/crud-list.template.ts", feature: "teleport" }));
  }, 180000);
});
