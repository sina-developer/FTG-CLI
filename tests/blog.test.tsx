// @vitest-environment jsdom
// What a blog needs from forms and tables, on the example spec: a post with a category, an
// author and tags, each with a list endpoint of its own. The runtime half; blog-cli.test.ts is
// the generator's.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import path from "node:path";
import { StrictMode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { planOptions } from "../src/cli/gen/options";
import { buildTableView, defaultFeatures } from "../src/cli/gen/table";
import { buildResource } from "../src/cli/openapi/ir";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import type { AccessDef, FormDef, FtgUiContract, OptionsDef, TableDef } from "../src/core";
import { createStaticPermissions, FtgForm, FtgProvider, optionsLoader, type ApiClient } from "../src/form";
import { FtgTable } from "../src/table";
import { builtinCells, listLabels } from "../src/table/cells";
import { createSampleApi, sampleDataSources, sampleRows, testUi } from "../src/testing";
import { repoRoot } from "./helpers";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const blogSpec = path.join(repoRoot, "examples", "blog-api.yaml");

async function postsTable(features?: string[]): Promise<TableDef> {
  const ir = buildList(await loadSpec(blogSpec, repoRoot), "listPosts", "core");
  const view = buildTableView(ir, "list-posts", features ?? defaultFeatures(ir));
  return { format: 1, id: view.id, model: ir.model, query: ir.query, columns: view.columns, filters: view.filters, rowActions: view.rowActions, features: view.features, pageSizes: view.pageSizes, pageSize: view.pageSize, density: "comfortable", empty: view.empty };
}

async function postForm(operationId: "createPost" | "updatePost"): Promise<FormDef> {
  const ir = buildResource(await loadSpec(blogSpec, repoRoot), "Post", [operationId], "core");
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  return { format: 1, id: view.id, model: ir.model, operation: ir.operations[operationId]!, layout: view.layout, sections: view.sections, rules: [], submit: view.submit };
}

function mountTable(table: TableDef, provider: Partial<Parameters<typeof FtgProvider>[0]> = {}) {
  const requests: string[] = [];
  const api = createSampleApi([table], { rows: 40, delay: 0, onRequest: (request) => requests.push(`${request.method} ${request.path}`) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter hasMemory>
        <FtgProvider ui={testUi} apis={{ core: api }} dataSources={sampleDataSources([table])} {...provider}>
          <FtgTable table={table} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), requests };
}

const dataRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody") && within(row).queryAllByRole("cell").length > 1);

describe("a filter by another record", () => {
  it("offers the records' names and asks the API for the chosen ID", async () => {
    const table = await postsTable();
    expect(table.filters.find((filter) => filter.name === "categoryId")).toMatchObject({ control: "select", dataSource: "category.options" });
    const { user, requests } = mountTable(table);
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(0));
    const filter = screen.getByRole("combobox", { name: "Category" }) as HTMLSelectElement;
    // The names come from the data source, not from typing an ID.
    await waitFor(() => expect(within(filter).getAllByRole("option").length).toBeGreaterThan(3));
    const offered = within(filter).getAllByRole("option").map((option) => option.textContent);
    expect(offered).toContain("Atlas category");
    await user.selectOptions(filter, "ref-2");
    await waitFor(() => expect(requests.at(-1)).toContain("categoryId=ref-2"));
    // The stand-in backend narrows the list the way the real one would: every row left has that category.
    await waitFor(() => expect(dataRows().every((row) => row.textContent?.includes("Borealis category"))).toBe(true));
  });

  it("gives a filter over a list of references the same treatment", async () => {
    const table = await postsTable();
    expect(table.query.filters.tagId).toMatchObject({ field: "tags", relation: { readField: "tags", idKey: "id", labelKey: "name", many: true } });
    expect(table.filters.find((filter) => filter.name === "tagId")).toMatchObject({ control: "select", dataSource: "tag.options" });
    const sources = sampleDataSources([table]);
    expect(Object.keys(sources).sort()).toEqual(["category.options", "tag.options"]);
    expect((await sources["tag.options"]?.())?.[0]).toEqual({ value: expect.stringMatching(/^ref-\d$/), label: expect.stringContaining("tags") });
  });
});

describe("a column for a list", () => {
  it("shows the names of references and the values of a plain list, and leaves a spreadsheet the same text", async () => {
    const table = await postsTable();
    const tags = table.columns.find((column) => column.name === "tags")!;
    expect(tags).toMatchObject({ cell: "list", options: { label: "name" } });
    expect(table.columns.find((column) => column.name === "keywords")).toMatchObject({ cell: "list" });
    const t = (message: { default: string } | string) => (typeof message === "string" ? message : message.default);
    expect(listLabels([{ id: "1", name: "React" }, { id: "2", name: "Forms" }], tags, t)).toEqual(["React", "Forms"]);
    expect(listLabels(["a", "", null, 3], { name: "keywords", cell: "list", header: { key: "k", default: "K" } }, t)).toEqual(["a", "3"]);
    expect(listLabels(["draft"], { name: "states", cell: "list", header: { key: "s", default: "S" }, choices: [{ value: "draft", label: { key: "d", default: "Draft" } }] }, t)).toEqual(["Draft"]);
    expect(listLabels("not a list", tags, t)).toEqual([]);

    const cell = (value: unknown, ui: FtgUiContract = testUi) => render(<div data-cell>{builtinCells.list?.({ value, row: {}, column: tags, ui, t, locale: "en" })}</div>).container;
    expect(cell([]).textContent).toBe("—");
    cleanup();
    // Without a Badge in the kit: the names, comma-joined.
    expect(cell([{ id: "1", name: "React" }, { id: "2", name: "Forms" }], { ...testUi, Badge: undefined }).textContent).toBe("React, Forms");
    cleanup();
    const Badge = ({ children }: { children?: React.ReactNode }) => <b>{children}</b>;
    const many = cell([1, 2, 3, 4, 5].map((id) => ({ id, name: `Tag ${id}` })), { ...testUi, Badge });
    expect([...many.querySelectorAll("b")].map((badge) => badge.textContent)).toEqual(["Tag 1", "Tag 2", "Tag 3"]);
    expect(many.textContent).toContain("+2");
    expect(many.querySelector("[data-ftg-list]")?.getAttribute("title")).toBe("Tag 1, Tag 2, Tag 3, Tag 4, Tag 5");
  });

  it("is drawn in the table from the rows the API returns", async () => {
    const generated = await postsTable();
    // The ninth column and later start hidden; this test is about one of them.
    const table = { ...generated, columns: generated.columns.map((column) => (column.name === "tags" ? { ...column, hidden: false } : column)) };
    mountTable(table);
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(0));
    const rows = sampleRows(table.model, 3) as { tags: { name: string }[] }[];
    const withTags = rows.findIndex((row) => row.tags.length > 0);
    expect(withTags).toBeGreaterThanOrEqual(0);
    expect(dataRows()[withTags]?.textContent).toContain(rows[withTags]?.tags[0]?.name);
  });
});

describe("the New button", () => {
  it("is on a table whose API can create, and opens the page of the form", async () => {
    const table = await postsTable();
    expect(table.query.create).toEqual({ operationId: "createPost", path: "/posts" });
    expect(table.features.find((feature) => feature.name === "create")).toEqual({ name: "create", options: { to: "/posts/new" } });
    const navigate = vi.fn();
    const { user } = mountTable(table, { navigate });
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(0));
    await user.click(screen.getByRole("button", { name: "New" }));
    expect(navigate).toHaveBeenCalledWith("/posts/new");
  });

  it("is not offered for an API without a POST, and not drawn for a user who may not create", async () => {
    const spec = await loadSpec(blogSpec, repoRoot);
    expect(defaultFeatures(buildList(spec, "listCategories", "core"))).not.toContain("create");
    expect(() => buildTableView(buildList(spec, "listCategories", "core"), "list-categories", ["create"])).toThrowError(/no POST endpoint/);

    const table = await postsTable();
    const access: AccessDef = { format: 1, entity: "post", operations: { createPost: { key: "post.create" } } };
    mountTable(table, { access: { post: access }, permissions: createStaticPermissions(["post.read"]) });
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    cleanup();
    mountTable(table, { access: { post: access }, permissions: createStaticPermissions(["post.create"]) });
    await waitFor(() => expect(screen.getByRole("button", { name: "New" })).toBeTruthy());
  });
});

describe("choices loaded from a list endpoint", () => {
  const categories: OptionsDef = { format: 1, name: "category.options", api: "core", entity: "category", operation: "listCategories", path: "/categories", itemsPath: "", value: "id", label: "name" };

  it("asks the API once for fields that ask together, and turns rows into choices", async () => {
    const request = vi.fn(async () => ({ status: 200, data: [{ id: 1, name: "News" }, { id: 2, name: "Guides" }, { name: "no id" }, null] }));
    const load = optionsLoader(categories, () => ({ core: { request } }));
    const [first, second] = await Promise.all([load({ field: "categoryId", values: {} }), load({ field: "categoryId", values: {} })]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ method: "GET", path: "/categories" });
    expect(first).toEqual([{ value: "1", label: "News" }, { value: "2", label: "Guides" }]);
    expect(second).toEqual(first);
    // A later ask loads again: the list may have changed.
    await load({ field: "categoryId", values: {} });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("reads rows from where the answer keeps them, with the page the generator worked out", async () => {
    const spec = await loadSpec(blogSpec, repoRoot);
    const authors = planOptions(spec, "author.options", "core")!;
    expect(authors.def).toMatchObject({ path: "/authors", query: { page: 0, size: 50 }, itemsPath: "items", value: "id", label: "name" });
    const request = vi.fn(async () => ({ status: 200, data: { items: [{ id: "a1", name: "Sara" }], total: 1 } }));
    expect(await optionsLoader(authors.def, () => ({ core: { request } }))({ field: "authorId", values: {} })).toEqual([{ value: "a1", label: "Sara" }]);
    expect(request).toHaveBeenCalledWith({ method: "GET", path: "/authors?page=0&size=50" });
  });

  it("says what is wrong instead of failing the form: no client, or an error answer", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await optionsLoader(categories, () => ({}))({ field: "categoryId", values: {} })).toEqual([]);
    expect(errors.mock.calls[0]?.[0]).toContain('needs the API client named "core"');
    expect(await optionsLoader(categories, () => ({ core: { request: async () => ({ status: 500, data: null }) } }))({ field: "categoryId", values: {} })).toEqual([]);
    expect(errors.mock.calls[1]?.[0]).toContain("answered 500");
    errors.mockRestore();
  });

  it("reaches a form through the provider's `options`, and a data source of the project's own replaces it", async () => {
    const form = await postForm("createPost");
    const views = form.sections.flatMap((section) => section.fields);
    // One rule for the name, whatever the field holds: one record or a list of them.
    expect(views.find((view) => view.name === "categoryId")?.dataSource).toBe("category.options");
    expect(views.find((view) => view.name === "tagIds")?.dataSource).toBe("tag.options");
    const spec = await loadSpec(blogSpec, repoRoot);
    const options = ["category.options", "author.options", "tag.options"].map((name) => planOptions(spec, name, "core")!.def);
    const request = vi.fn(async ({ path: asked }: { path: string }) => {
      if (asked.startsWith("/categories")) return { status: 200, data: [{ id: "c1", name: "News" }] };
      if (asked.startsWith("/authors")) return { status: 200, data: { items: [{ id: "a1", name: "Sara" }], total: 1 } };
      return { status: 200, data: { items: [{ id: "t1", name: "React" }] } };
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }} options={options} dataSources={{ "reviewer.options": async () => [{ value: "r1", label: "Omid" }], "author.options": async () => [{ value: "mine", label: "From the project" }] }}>
        <FtgForm form={form} />
      </FtgProvider>,
    );
    await waitFor(() => expect(screen.getByText("News")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("React")).toBeTruthy());
    expect(screen.getByText("From the project")).toBeTruthy();
    expect(screen.queryByText("Sara")).toBeNull();
    expect(request.mock.calls.map(([call]) => call.path).sort()).toEqual(["/categories", "/tags"]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("the project's own data sources beside generated ones", () => {
  it("are asked as they are: an object that answers any name keeps doing so, and only gives way where it has nothing", async () => {
    const form = await postForm("createPost");
    const spec = await loadSpec(blogSpec, repoRoot);
    const options = [planOptions(spec, "category.options", "core")!.def];
    const request = vi.fn(async () => ({ status: 200, data: [{ id: "c1", name: "From the API" }] }));
    // An app (the playground) may answer names on the fly. Here: everything except what ftg generated.
    const fallback = async () => [{ value: "x", label: "From the fallback" }];
    const own = new Proxy({} as Record<string, typeof fallback>, { get: (_target, name) => (name === "category.options" ? undefined : fallback) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }} options={options} dataSources={own}>
        <FtgForm form={form} />
      </FtgProvider>,
    );
    await waitFor(() => expect(screen.getByText("From the API")).toBeTruthy());
    // Author, reviewer and tags have no generated loader here: the project's object still answers for them.
    await waitFor(() => expect(screen.getAllByText("From the fallback").length).toBeGreaterThanOrEqual(3));
    expect(request).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("an edit form", () => {
  it("loads its record once: in development's double render, and when the provider gets new objects", async () => {
    const form = await postForm("updatePost");
    const record = { id: "p1", title: "Hello", slug: "hello", status: "draft", category: { id: "c1", name: "News" }, author: { id: "a1", name: "Sara" }, tags: [], version: 3 };
    const request = vi.fn(async ({ method }: { method: string }) => ({ status: 200, data: method === "GET" ? record : {} }));
    let rerender: (() => void) | undefined;
    function App() {
      const [, setRound] = useState(0);
      rerender = () => setRound((value) => value + 1);
      // A new `apis` object and a new client on every render, as an app that builds them inline has.
      const api: ApiClient = { request };
      return (
        <FtgProvider ui={testUi} apis={{ core: api }} dataSources={{ "category.options": async () => [], "author.options": async () => [], "reviewer.options": async () => [], "tag.options": async () => [] }}>
          <FtgForm form={form} params={{ id: "p1" }} />
        </FtgProvider>
      );
    }
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await waitFor(() => expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("Hello"));
    const loads = () => request.mock.calls.filter(([call]) => call.method === "GET").length;
    expect(loads()).toBe(1);
    rerender?.();
    rerender?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loads()).toBe(1);
    // What was typed is still there, and nothing was fetched again.
    expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("Hello");
  });

  it("loads again for another record", async () => {
    const form = await postForm("updatePost");
    const request = vi.fn(async ({ path: asked }: { path: string }) => ({ status: 200, data: { id: asked.split("/").pop(), title: `Post ${asked.split("/").pop()}`, slug: "s", status: "draft", category: { id: "c1", name: "News" }, author: { id: "a1", name: "Sara" }, tags: [], version: 1 } }));
    const sources = { "category.options": async () => [], "author.options": async () => [], "reviewer.options": async () => [], "tag.options": async () => [] };
    const view = render(
      <FtgProvider ui={testUi} apis={{ core: { request } }} dataSources={sources}>
        <FtgForm form={form} params={{ id: "1" }} />
      </FtgProvider>,
    );
    await waitFor(() => expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("Post 1"));
    view.rerender(
      <FtgProvider ui={testUi} apis={{ core: { request } }} dataSources={sources}>
        <FtgForm form={form} params={{ id: "2" }} />
      </FtgProvider>,
    );
    await waitFor(() => expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("Post 2"));
    expect(request.mock.calls.map(([call]) => call.path)).toEqual(["/posts/1", "/posts/2"]);
  });
});
