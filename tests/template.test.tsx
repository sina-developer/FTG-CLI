// @vitest-environment jsdom
// Templates: one arrangement for many forms or tables. What a usage works out to, what happens
// when it does not fit, and that the result is an ordinary schema the engines draw.
// template-cli.test.ts covers the commands.
import { cleanup, render } from "@testing-library/react";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { buildTableView, defaultFeatures } from "../src/cli/gen/table";
import { buildResource } from "../src/cli/openapi/ir";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import {
  checkTemplate,
  defineColumnPreset,
  defineFieldPreset,
  defineTemplate,
  fromTemplate,
  latestVersion,
  templateRecord,
  type FormDef,
  type FormUse,
  type TableDef,
  type TableUse,
} from "../src/core";
import { FtgForm, FtgProvider } from "../src/form";
import { createTestApi, formReady, testUi } from "../src/testing";
import { repoRoot } from "./helpers";

afterEach(cleanup);

const blogSpec = path.join(repoRoot, "examples", "blog-api.yaml");
const codes = (schema: unknown) => (templateRecord(schema)?.problems ?? []).map((problem) => problem.code);
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

async function postForm(operationId: "createPost" | "updatePost" = "createPost"): Promise<FormDef> {
  const ir = buildResource(await loadSpec(blogSpec, repoRoot), "Post", [operationId], "core");
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  return { format: 1, id: view.id, model: ir.model, operation: ir.operations[operationId]!, layout: view.layout, sections: view.sections, rules: [], submit: view.submit };
}

async function postsTable(): Promise<TableDef> {
  const ir = buildList(await loadSpec(blogSpec, repoRoot), "listPosts", "core");
  const view = buildTableView(ir, "list-posts", defaultFeatures(ir));
  return { format: 1, id: view.id, model: ir.model, query: ir.query, columns: view.columns, filters: view.filters, rowActions: view.rowActions, features: view.features, pageSizes: view.pageSizes, pageSize: view.pageSize, density: "comfortable", empty: view.empty };
}

/** What a form brings to a template: its own half. */
const formUse = (form: FormDef, more: Partial<FormUse> = {}): FormUse => ({ version: 1, id: form.id, model: form.model, operation: form.operation, fields: form.sections.flatMap((section) => section.fields), submit: form.submit, ...more });
const tableUse = (table: TableDef, more: Partial<TableUse> = {}): TableUse => ({ version: 1, id: table.id, model: table.model, query: table.query, columns: table.columns, filters: table.filters, empty: table.empty, ...more });

const article = defineTemplate({
  format: 1,
  kind: "form",
  name: "article",
  description: "A headline, a state, and the rest in two steps.",
  versions: {
    1: {
      params: {
        title: { kind: "field", type: "string", description: "what a person calls the record" },
        status: { kind: "field", type: "enum", optional: true },
        columns: { kind: "value", type: "number", default: 2 },
      },
      form: {
        layout: { type: "wizard", columns: { param: "columns" } },
        sections: [
          { id: "basics", title: { key: "tpl.article.basics", default: "Basics" }, fields: [{ param: "title", span: 2 }, { param: "status", widget: "segmented" }] },
          { id: "dates", title: { key: "tpl.article.dates", default: "Dates" }, fields: [{ rest: true, only: { type: ["date", "datetime"] } }] },
          { id: "more", title: { key: "tpl.article.more", default: "Everything else" }, fields: [{ rest: true }] },
        ],
        rules: [{ field: { param: "status" }, disabledWhen: { field: { param: "title" }, op: "empty" } }],
      },
    },
  },
});

describe("a form that uses a template", () => {
  it("is an ordinary form: the template's layout and sections, the form's own fields", async () => {
    const plain = await postForm();
    const form = fromTemplate(article, formUse(plain, { params: { title: "title", status: "status" } }));

    expect(codes(form)).toEqual([]);
    expect(form.layout).toEqual({ type: "wizard", columns: 2 });
    expect(form.sections.map((section) => section.id)).toEqual(["basics", "dates", "more"]);
    expect(form.sections[0]?.fields.map((field) => field.name)).toEqual(["title", "status"]);
    // The template's settings land on the form's own field: the label and choices stay.
    expect(form.sections[0]?.fields[0]).toMatchObject({ name: "title", span: 2, label: { key: "post.field.title" } });
    expect(form.sections[0]?.fields[1]).toMatchObject({ name: "status", widget: "segmented" });
    expect(form.sections[0]?.fields[1]?.choices).toHaveLength(3);
    // A place can take the remaining fields of one kind; the last one takes what is left, in the form's own order.
    expect(form.sections[1]?.fields.map((field) => field.name)).toEqual(["publishedAt"]);
    const rest = plain.sections.flatMap((section) => section.fields).map((field) => field.name).filter((name) => !["title", "status", "publishedAt"].includes(name));
    expect(form.sections[2]?.fields.map((field) => field.name)).toEqual(rest);
    // No field is lost or doubled.
    expect(form.sections.flatMap((section) => section.fields)).toHaveLength(plain.sections.flatMap((section) => section.fields).length);
    expect(form.rules).toEqual([{ field: "status", disabledWhen: { field: "title", op: "empty" } }]);
    // It says where it came from, in plain data and for the tools.
    expect(form.template).toEqual({ name: "article", version: 1 });
    expect(JSON.parse(JSON.stringify(form)).template).toEqual({ name: "article", version: 1 });
    expect(templateRecord(form)?.use.params).toEqual({ title: "title", status: "status" });
    expect(templateRecord(plain)).toBeUndefined();
  });

  it("leaves out what needs a parameter the form does not give", async () => {
    const form = fromTemplate(article, formUse(await postForm(), { params: { title: "title" } }));
    expect(codes(form)).toEqual([]);
    // No status: its place is empty, the rule that names it is gone, and status is an ordinary field among the rest.
    expect(form.sections[0]?.fields.map((field) => field.name)).toEqual(["title"]);
    expect(form.rules).toEqual([]);
    expect(form.sections[2]?.fields.map((field) => field.name)).toContain("status");
    expect(form.sections[2]?.fields.find((field) => field.name === "status")?.widget).not.toBe("segmented");
  });

  it("lets one form change what the template says, and only there", async () => {
    const form = fromTemplate(
      article,
      formUse(await postForm(), {
        params: { title: "title", status: "status", columns: 3 },
        overrides: {
          layout: { type: "tabs" },
          sections: { more: { title: { key: "post.more", default: "The rest of the post" } } },
          fields: { status: { widget: "select" }, excerpt: { span: 3 } },
          rules: [{ field: "slug", requiredWhen: { field: "status", op: "eq", value: "published" } }],
        },
      }),
    );
    expect(form.layout).toEqual({ type: "tabs", columns: 3 });
    expect(form.sections[2]?.title?.default).toBe("The rest of the post");
    expect(form.sections[0]?.fields[1]?.widget).toBe("select");
    expect(form.sections[2]?.fields.find((field) => field.name === "excerpt")?.span).toBe(3);
    expect(form.rules).toHaveLength(2);
    expect(codes(form)).toEqual([]);
  });

  it("says what does not fit, with the fix, and still draws every field", async () => {
    const error = quiet();
    const plain = await postForm();
    const all = plain.sections.flatMap((section) => section.fields).length;

    const missing = fromTemplate(article, formUse(plain));
    expect(templateRecord(missing)?.problems[0]).toMatchObject({ code: "TEMPLATE_PARAM_MISSING", param: "title", severity: "error", fix: expect.stringContaining("slug") });
    expect(missing.sections.flatMap((section) => section.fields)).toHaveLength(all);

    const wrongType = fromTemplate(article, formUse(plain, { params: { title: "title", status: "slug" } }));
    expect(templateRecord(wrongType)?.problems[0]).toMatchObject({ code: "TEMPLATE_PARAM_TYPE", param: "status", field: "slug", expected: "enum", got: "string", fix: expect.stringContaining("status") });
    // A wrong answer counts as none: nothing is drawn from it.
    expect(wrongType.sections[0]?.fields.map((field) => field.name)).toEqual(["title"]);

    expect(codes(fromTemplate(article, formUse(plain, { params: { title: "headline" } })))).toEqual(["TEMPLATE_PARAM_FIELD_UNKNOWN"]);
    expect(codes(fromTemplate(article, formUse(plain, { params: { title: "title", colour: "red" } })))).toEqual(["TEMPLATE_PARAM_UNKNOWN"]);
    expect(codes(fromTemplate(article, formUse(plain, { params: { title: "title", columns: "two" as unknown as number } })))).toEqual(["TEMPLATE_PARAM_TYPE"]);
    expect(codes(fromTemplate(article, formUse(plain, { params: { title: "title" }, overrides: { fields: { nope: { span: 2 } }, sections: { nope: {} } } })))).toEqual(["TEMPLATE_OVERRIDE_UNKNOWN", "TEMPLATE_OVERRIDE_UNKNOWN"]);

    const noVersion = fromTemplate(article, formUse(plain, { version: 7, params: { title: "title" } }));
    expect(templateRecord(noVersion)?.problems[0]).toMatchObject({ code: "TEMPLATE_VERSION_UNKNOWN", fix: expect.stringContaining("1") });
    expect(noVersion.sections).toHaveLength(1);
    expect(noVersion.sections[0]?.fields).toHaveLength(all);

    // While developing, the console says it once per form.
    expect(error).toHaveBeenCalled();
    expect(String(error.mock.calls[0]?.[0])).toContain("ftg validate");
    error.mockRestore();
  });

  it("never loses a field the template has no place for", async () => {
    const narrow = defineTemplate({ format: 1, kind: "form", name: "narrow", versions: { 1: { params: { title: { kind: "field" } }, form: { sections: [{ id: "only", fields: [{ param: "title" }] }] } } } });
    const plain = await postForm();
    const form = fromTemplate(narrow, formUse(plain, { params: { title: "title" } }));
    expect(form.sections[0]?.fields).toHaveLength(plain.sections.flatMap((section) => section.fields).length);
    expect(form.sections[0]?.fields[0]?.name).toBe("title");
    expect(templateRecord(form)?.leftOut.every((entry) => entry.what === "field")).toBe(true);
    expect(form.layout).toEqual({ type: "grid", columns: 1 });
  });

  it("keeps old versions working beside new ones", async () => {
    const twice = defineTemplate({
      format: 1,
      kind: "form",
      name: "twice",
      versions: {
        1: { form: { layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: [{ rest: true }] }] } },
        2: { changes: "Two columns, and the headline first.", params: { title: { kind: "field", type: "string" } }, form: { layout: { type: "grid", columns: 2 }, sections: [{ id: "main", fields: [{ param: "title", span: 2 }, { rest: true }] }] } },
      },
    });
    const plain = await postForm();
    expect(latestVersion(twice)).toBe(2);
    expect(fromTemplate(twice, formUse(plain)).layout.columns).toBe(1);
    const moved = fromTemplate(twice, formUse(plain, { version: 2, params: { title: "slug" } }));
    expect(moved.layout.columns).toBe(2);
    expect(moved.sections[0]?.fields[0]).toMatchObject({ name: "slug", span: 2 });
  });

  it("is drawn by the form engine like any other form", async () => {
    const plain = await postForm();
    const grid = defineTemplate({ format: 1, kind: "form", name: "headline-last", versions: { 1: { params: { title: { kind: "field" } }, form: { layout: { type: "grid", columns: 2 }, sections: [{ id: "a", fields: [{ rest: true }] }, { id: "b", fields: [{ param: "title" }] }] } } } });
    const form = fromTemplate(grid, formUse(plain, { params: { title: "title" } }));
    render(
      <FtgProvider ui={testUi} apis={{ core: createTestApi("http://api.test", { preset: "generic", validationErrors: { status: [400, 422], errorsPath: "errors", fieldKey: "field", messageKey: "message" } } as never) }} dataSources={new Proxy({}, { get: () => async () => [] })}>
        <FtgForm form={form} />
      </FtgProvider>,
    );
    await formReady();
    const drawn = [...document.querySelectorAll<HTMLElement>("[data-ftg-field]")].map((node) => node.dataset.ftgField);
    expect(drawn[drawn.length - 1]).toBe("title");
    expect(drawn).toHaveLength(plain.sections.flatMap((section) => section.fields).length);
  });
});

const crud = defineTemplate({
  format: 1,
  kind: "table",
  name: "crud-list",
  versions: {
    1: {
      params: {
        title: { kind: "field", type: "string" },
        status: { kind: "field", type: "enum", optional: true },
        editTo: { kind: "value", type: "string", optional: true },
        newTo: { kind: "value", type: "string", optional: true },
      },
      table: {
        columns: [{ param: "title", pinned: true, width: 320 }, { param: "status", cell: "badge", width: 140 }, { rest: true }],
        features: [{ name: "search" }, { name: "filters" }, { name: "view" }, { name: "grouping" }, { name: "row-selection" }, { name: "bulk-actions" }, { name: "pagination" }, { name: "create", options: { to: { param: "newTo" } } }],
        rowActions: [
          { id: "edit", label: { key: "ftg.action.edit", default: "Edit" }, kind: "navigate", to: { param: "editTo" } },
          { id: "delete", label: { key: "ftg.action.delete", default: "Delete" }, kind: "delete", destructive: true, bulk: true },
        ],
        pageSizes: [25, 50],
        pageSize: 25,
        density: "compact",
        defaultSort: { param: "title", desc: true },
      },
    },
  },
});

describe("a table that uses a template", () => {
  it("gets its column order, tools, row actions and page size from the template", async () => {
    const plain = await postsTable();
    const table = fromTemplate(crud, tableUse(plain, { params: { title: "title", status: "status", editTo: "/posts/{id}/edit", newTo: "/posts/new" } }));
    expect(codes(table)).toEqual([]);
    expect(table.columns.slice(0, 2)).toMatchObject([
      { name: "title", pinned: true, width: 320, header: { key: "post.field.title" } },
      { name: "status", cell: "badge", width: 140 },
    ]);
    expect(table.columns).toHaveLength(plain.columns.length);
    expect(table.rowActions.map((action) => [action.id, action.to])).toEqual([["edit", "/posts/{id}/edit"], ["delete", undefined]]);
    expect(table.features.find((feature) => feature.name === "create")).toEqual({ name: "create", options: { to: "/posts/new" } });
    expect(table).toMatchObject({ pageSizes: [25, 50], pageSize: 25, density: "compact", template: { name: "crud-list", version: 1 } });
    // The posts list is paged by the API, so it cannot be grouped in the browser: the template offers, the table does not take.
    expect(table.features.map((feature) => feature.name)).not.toContain("grouping");
    expect(templateRecord(table)?.leftOut).toContainEqual(expect.objectContaining({ what: "feature", name: "grouping" }));
    // Filters, the empty text and the endpoint are the table's own.
    expect(table.filters).toBe(plain.filters);
    expect(table.query).toBe(plain.query);
  });

  it("takes only what its API can do, and drops what needs a value it was not given", async () => {
    const plain = await postsTable();
    const query = { ...plain.query, remove: undefined, sort: undefined };
    const table = fromTemplate(crud, tableUse({ ...plain, query }, { params: { title: "title" } }));
    expect(codes(table)).toEqual([]);
    // No route for editing or creating: no Edit action and no New button. No DELETE endpoint: no Delete.
    expect(table.rowActions).toEqual([]);
    expect(table.features.map((feature) => feature.name)).not.toContain("create");
    expect(templateRecord(table)?.leftOut).toEqual(expect.arrayContaining([expect.objectContaining({ what: "action", name: "delete" }), expect.objectContaining({ what: "sort", name: "title" })]));
    expect(table.defaultSort).toBeUndefined();
    // Sorted by the column the parameter names, when the API sorts by it.
    const sortable = fromTemplate(crud, tableUse({ ...plain, query: { ...plain.query, sort: { param: "sort", fields: { title: { asc: "title,asc", desc: "title,desc" } } } } }, { params: { title: "title" } }));
    expect(sortable.defaultSort).toBe("-title");
  });

  it("hides the columns it has no place for, and lets one table change the rest", async () => {
    const short = defineTemplate({ format: 1, kind: "table", name: "short", versions: { 1: { params: { title: { kind: "field" }, shown: { kind: "fields", optional: true } }, table: { columns: [{ param: "title" }, { param: "shown", align: "end" }], features: [{ name: "search" }, { name: "pagination" }] } } } });
    const plain = await postsTable();
    const table = fromTemplate(
      short,
      tableUse(plain, {
        params: { title: "title", shown: ["status", "publishedAt"] },
        overrides: {
          columns: { slug: { hidden: false }, title: { width: 400 } },
          features: { search: false, pagination: { sizes: "few" }, refresh: {} },
          rowActions: { open: { kind: "navigate", to: "/posts/{id}", label: { key: "post.open", default: "Open" } }, edit: false },
          pageSize: 50,
          density: "compact",
          defaultSort: "-publishedAt",
        },
      }),
    );
    expect(codes(table)).toEqual([]);
    expect(table.columns.slice(0, 3).map((column) => [column.name, column.align])).toEqual([["title", undefined], ["status", "end"], ["publishedAt", "end"]]);
    expect(table.columns[0]?.width).toBe(400);
    expect(table.columns.filter((column) => !column.hidden).map((column) => column.name)).toEqual(["title", "status", "publishedAt", "slug"]);
    expect(table.features).toEqual([{ name: "pagination", options: { sizes: "few" } }, { name: "refresh" }]);
    expect(table.rowActions).toEqual([{ kind: "navigate", to: "/posts/{id}", label: { key: "post.open", default: "Open" }, id: "open" }]);
    expect(table).toMatchObject({ pageSize: 50, density: "compact", defaultSort: "-publishedAt", pageSizes: [10, 20, 50, 100] });
  });

  it("refuses a form template", async () => {
    const error = quiet();
    const table = fromTemplate(article as never, tableUse(await postsTable()));
    expect(codes(table)).toEqual(["TEMPLATE_KIND"]);
    expect(table.columns.length).toBeGreaterThan(0);
    error.mockRestore();
  });
});

describe("a template file", () => {
  it("is checked by itself", () => {
    expect(checkTemplate(article)).toEqual([]);
    expect(checkTemplate(crud)).toEqual([]);
    const found = (template: unknown) => checkTemplate(template as never).map((problem) => problem.code);

    expect(found({ format: 1, kind: "form", name: "Bad Name", versions: { 1: { form: { sections: [{ id: "a", fields: [{ rest: true }] }] } } } })).toEqual(["TEMPLATE_INVALID"]);
    expect(found({ format: 1, kind: "chart", name: "x", versions: {} })).toEqual(["TEMPLATE_INVALID"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: {} })).toEqual(["TEMPLATE_INVALID"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { form: { sections: [{ id: "a", fields: [{ param: "title" }, { rest: true }] }] } } } })).toEqual(["TEMPLATE_PARAM_UNDEFINED"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { params: { title: { kind: "field" }, extra: { kind: "field" } }, form: { sections: [{ id: "a", fields: [{ param: "title" }, { rest: true }] }] } } } })).toEqual(["TEMPLATE_PARAM_UNUSED"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { params: { cols: { kind: "value", type: "number" } }, form: { sections: [{ id: "a", fields: [{ param: "cols" }, { rest: true }] }] } } } })).toEqual(["TEMPLATE_SLOT_NOT_A_FIELD"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { params: { t: { kind: "field" } }, form: { sections: [{ id: "a", fields: [{ param: "t" }, { param: "t" }, { rest: true }] }] } } } })).toEqual(["TEMPLATE_SLOT_DUPLICATE"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { params: { t: { kind: "field" } }, form: { sections: [{ id: "a", fields: [{ param: "t" }] }] } } } })).toEqual(["TEMPLATE_NO_REST"]);
    expect(found({ format: 1, kind: "form", name: "x", versions: { 1: { form: { sections: [{ id: "a", fields: [{ rest: true }] }, { id: "a", fields: [{ rest: true }] }] } } } })).toEqual(["TEMPLATE_REST_UNREACHABLE", "TEMPLATE_INVALID"]);
    // A table may show only what it names: no warning for leaving the rest out.
    expect(found({ format: 1, kind: "table", name: "x", versions: { 1: { params: { t: { kind: "field" } }, table: { columns: [{ param: "t" }] } } } })).toEqual([]);
  });

  it("can share one field's or column's settings as a preset", () => {
    const phone = defineFieldPreset({ widget: "phone", span: 1, options: { country: "IR" } });
    const money = defineColumnPreset({ cell: "money", align: "end", width: 140 });
    expect({ name: "mobile", label: { key: "user.field.mobile", default: "Mobile" }, ...phone }).toMatchObject({ name: "mobile", widget: "phone" });
    expect({ name: "total", header: { key: "invoice.field.total", default: "Total" }, ...money }).toMatchObject({ cell: "money", align: "end" });
  });
});
