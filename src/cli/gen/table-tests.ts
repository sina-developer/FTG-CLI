import { initialValues } from "../../core/form-values";
import { projectMetas } from "../project/widgets";
import { PACKAGE_NAME } from "../../core/version";
import { buildPayload } from "../../form/submit";
import { builtinTransforms } from "../../core/transforms";
import { sampleRows, shapeTree } from "../../testing/sample-api";
import type { ListIR } from "../openapi/list";
import { printTs, raw } from "../util/print-ts";
import type { TableView } from "./table";
import type { TestRunner } from "./tests";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let node = target;
  parts.slice(0, -1).forEach((part) => {
    node = (node[part] ??= {}) as Record<string, unknown>;
  });
  node[parts[parts.length - 1] as string] = value;
}

/**
 * The test file of one table. It checks the table's contract with its API against a mock
 * server: the rows and columns show, and paging, sorting, filtering, searching and deleting send
 * what the API expects. Only what the table and the endpoint actually have is tested.
 */
export function buildTableTest(ir: ListIR, view: TableView, runner: TestRunner): string {
  const query = ir.query;
  const has = (name: string) => view.features.some((feature) => feature.name === name);
  const inBrowser = query.pagination.style === "none";
  const visible = view.columns.filter((column) => !column.hidden);
  // A table with tree rows gets one top-level row with three rows under it; any other gets three rows.
  const treeOptions = view.features.find((feature) => feature.name === "tree")?.options as { children?: string; parent?: string } | undefined;
  const tree = treeOptions && (typeof treeOptions.children === "string" || typeof treeOptions.parent === "string") ? treeOptions : undefined;
  const rows = tree ? shapeTree(sampleRows(ir.model, 4), tree, query.rowId) : sampleRows(ir.model, 3);
  const total = view.pageSize * 2 + 3;

  // One page as the API returns it: the rows where the response keeps them, and a total that says there is more.
  let page: unknown = rows;
  if (query.response.itemsPath !== "") {
    const body: Record<string, unknown> = {};
    // Printed as a reference to the `rows` constant, so the rows are written once.
    setPath(body, query.response.itemsPath, raw("rows"));
    if (query.response.totalPath) setPath(body, query.response.totalPath, inBrowser ? rows.length : total);
    page = body;
  }

  const mswPath = query.path.replace(/\{(\w+)\}/g, ":$1");
  const params = [...query.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string);
  const paramsProp = params.length > 0 ? ` params={${printTs(Object.fromEntries(params.map((name) => [name, "1"])))}}` : "";
  const removePath = query.remove?.path.replace(/\{(\w+)\}/g, ":$1");
  const canDelete = Boolean(query.remove) && view.rowActions.some((action) => action.kind === "delete");
  const deleteLabel = view.rowActions.find((action) => action.kind === "delete")?.label.default ?? "Delete";

  // The first plain-text column: its value is on screen exactly as the API sent it.
  const textColumn = visible.find((column) => (column.cell === "text" || column.cell === "email") && !column.path && typeof rows[0]?.[column.name] === "string");
  const sortable = inBrowser ? undefined : visible.map((column) => ({ column, values: query.sort?.fields[column.name] })).find((entry) => entry.values?.asc || entry.values?.desc);
  const filter = has("filters") ? view.filters.find((entry) => (entry.control === "select" && entry.choices?.[0]) || entry.control === "boolean") : undefined;
  const filterValue = filter?.control === "boolean" ? "true" : filter?.choices?.[0]?.value;
  const searches = has("search") && Boolean(query.search) && !inBrowser;
  const pages = has("pagination") && !inBrowser && query.pagination.style !== "none";

  // Editing in place: a plain text column to change, and a first row the endpoint would accept as it is.
  const edit = has("row-edit") || has("batch-edit") ? view.edit : undefined;
  const batch = has("batch-edit");
  const editColumn = edit
    ? visible.find((column) => {
        const field = edit.operation.write.fields[column.name];
        const editView = edit.fields.find((entry) => entry.name === column.name);
        return !column.path && editView?.widget === "text" && field?.type === "string" && !field.pattern && !field.format && (field.maxLength === undefined || field.maxLength >= 7) && typeof rows[0]?.[column.name] === "string";
      })
    : undefined;
  const editCheck = edit && editColumn && rows[0] ? buildPayload(edit.operation, undefined, initialValues(edit.fields, edit.operation, { ...rows[0], [editColumn.name]: "Changed" }, undefined, projectMetas()), builtinTransforms) : undefined;
  const canEdit = Boolean(editCheck && Object.keys(editCheck.errors).length === 0 && Object.keys(editCheck.nested).length === 0);
  const updatePath = query.update?.path.replace(/\{(\w+)\}/g, ":$1");

  const header = runner === "vitest" ? "// @vitest-environment jsdom" : "/**\n * @jest-environment jest-fixed-jsdom\n */";
  const runnerImport = runner === "vitest" ? `import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";` : `import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";`;

  const lines: string[] = [];
  const push = (text = "") => lines.push(text);
  push(header);
  push(`// Generated by ftg for the "${query.id}" table. Yours to extend: regenerating asks before replacing your edits.`);
  push(`// It checks what the table shows and what it asks the API for, against a mock server. It draws`);
  push(`// with ftg's native-element test kit, so it does not depend on the UI kit.`);
  push(`import { QueryClient, QueryClientProvider } from "@tanstack/react-query";`);
  push(`import { cleanup, render, screen, waitFor, within } from "@testing-library/react";`);
  push(`import userEvent from "@testing-library/user-event";`);
  push(`import { http, HttpResponse } from "msw";`);
  push(`import { setupServer } from "msw/node";`);
  push(`import { NuqsTestingAdapter } from "nuqs/adapters/testing";`);
  push(runnerImport);
  push(`import { FtgProvider } from "${PACKAGE_NAME}/form";`);
  push(`import { FtgTable } from "${PACKAGE_NAME}/table";`);
  push(`import { createTestApi, testUi } from "${PACKAGE_NAME}/testing";`);
  push(`import { ${view.exportName} } from "../model/${view.feature}.table";`);
  push();
  push(`const BASE_URL = "http://api.test";`);
  push(`const table = ${view.exportName};`);
  push();
  push(tree ? `/** A parent and the three rows under it, as the API returns them. */` : `/** Three rows as the API returns them. */`);
  push(`const rows = ${printTs(rows)};`);
  push();
  push(inBrowser ? `/** The whole list: this endpoint returns everything at once. */` : `/** One page of the list. The total says there are more pages. */`);
  push(`const page = ${query.response.itemsPath === "" ? "rows" : printTs(page)};`);
  push(`/** How many rows of data are on screen once the list has loaded. */`);
  push(`const shown = ${tree ? 4 : "rows.length"};`);
  push();
  push(`/** What the mock server was asked for: the query string of each list request, and each delete. */`);
  push(`const requests: string[] = [];`);
  if (canEdit) push(`/** The body of each request that saved a row. */\nconst bodies: unknown[] = [];`);
  push(`const server = setupServer(`);
  push(`  http.get(\`\${BASE_URL}${mswPath}\`, ({ request }) => {`);
  push(`    requests.push(new URL(request.url).search);`);
  push(`    return HttpResponse.json(page);`);
  push(`  }),`);
  if (canDelete && removePath) {
    push(`  http.delete(\`\${BASE_URL}${removePath}\`, ({ request }) => {`);
    push(`    requests.push(\`DELETE \${new URL(request.url).pathname}\`);`);
    push(`    return new HttpResponse(null, { status: 204 });`);
    push(`  }),`);
  }
  if (canEdit && edit && editColumn && updatePath) {
    push(`  http.${edit.operation.method.toLowerCase()}(\`\${BASE_URL}${updatePath}\`, async ({ request }) => {`);
    push(`    const body = (await request.json()) as Record<string, unknown>;`);
    push(`    bodies.push(body);`);
    push(`    requests.push(\`${edit.operation.method} \${new URL(request.url).pathname}\`);`);
    push(`    return HttpResponse.json({ ...rows[0], ${editColumn.name}: body.${editColumn.name} });`);
    push(`  }),`);
  }
  push(`);`);
  push();
  push(`beforeAll(() => server.listen());`);
  push(`afterEach(() => {`);
  push(`  cleanup();`);
  push(`  server.resetHandlers();`);
  push(`  requests.length = 0;`);
  if (canEdit) push(`  bodies.length = 0;`);
  push(`  // The table remembers a user's column layout; each test starts without one.`);
  push(`  window.localStorage.clear();`);
  push(`});`);
  push(`afterAll(() => server.close());`);
  push();
  push(`function mount() {`);
  push(`  render(`);
  push(`    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>`);
  push(`      <NuqsTestingAdapter hasMemory>`);
  push(`        <FtgProvider ui={testUi} apis={{ [table.query.api]: createTestApi(BASE_URL) }}>`);
  push(`          <FtgTable table={table}${paramsProp} />`);
  push(`        </FtgProvider>`);
  push(`      </NuqsTestingAdapter>`);
  push(`    </QueryClientProvider>,`);
  push(`  );`);
  push(`  return userEvent.setup();`);
  push(`}`);
  push();
  push(`/** The rows of data on screen (not the loading or empty rows, group headings or details). */`);
  push(`const dataRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody") && row.getAttribute("data-state") !== "group" && within(row).queryAllByRole("cell").length > 1);`);
  push(`const columnHeader = (name: string) => document.querySelector(\`thead [data-ftg-column="\${name}"]\`) as HTMLElement;`);
  push(`/** Whether the table file still shows this column. What a test checks about one column is skipped once that column is hidden. */`);
  push(`const isShown = (name: string) => table.columns.some((column) => column.name === name && !column.hidden);`);
  push(`/** The query string of the latest list request. */`);
  push(`const lastQuery = () => new URLSearchParams(requests.filter((entry) => !/^(DELETE|PUT|PATCH) /.test(entry)).at(-1));`);
  push();
  push(`describe("${view.feature} table", () => {`);

  push(`  it("shows a column per field and the rows the API returns", async () => {`);
  push(`    mount();`);
  push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
  push(`    // Read from the table file, so hiding, adding or renaming a column there does not fail this test.`);
  push(`    const visible = table.columns.filter((column) => !column.hidden);`);
  push(`    expect(visible.length).toBeGreaterThan(0);`);
  push(`    for (const column of visible) expect(columnHeader(column.name).textContent).toContain(column.header.default);`);
  if (textColumn) push(`    if (isShown(${JSON.stringify(textColumn.name)})) expect(dataRows()[0]?.textContent).toContain(rows[0]?.${textColumn.name});`);
  push(`  });`);

  if (pages) {
    const pagination = query.pagination;
    push();
    push(`  it("asks the API for the next page", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(screen.getByRole("button", { name: "Next page" }));`);
    if (pagination.style === "page") {
      push(`    await waitFor(() => expect(lastQuery().get(${JSON.stringify(pagination.pageParam)})).toBe("${pagination.base + 1}"));`);
      if (pagination.sizeParam) push(`    expect(lastQuery().get(${JSON.stringify(pagination.sizeParam)})).toBe("${view.pageSize}");`);
    } else if (pagination.style === "offset") {
      push(`    await waitFor(() => expect(lastQuery().get(${JSON.stringify(pagination.offsetParam)})).toBe("${view.pageSize}"));`);
      push(`    expect(lastQuery().get(${JSON.stringify(pagination.limitParam)})).toBe("${view.pageSize}");`);
    }
    push(`  });`);
  }

  if (sortable && query.sort) {
    const value = sortable.values?.asc ?? sortable.values?.desc;
    push();
    push(`  (isShown(${JSON.stringify(sortable.column.name)}) ? it : it.skip)("sorts through the API", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(within(columnHeader(${JSON.stringify(sortable.column.name)})).getByRole("button", { name: /^${escapeRegExp(sortable.column.header.default)}/ }));`);
    push(`    await waitFor(() => expect(lastQuery().get(${JSON.stringify(query.sort.param)})).toBe(${JSON.stringify(value)}));`);
    push(`  });`);
  }

  if (filter && filterValue) {
    push();
    push(`  it("sends a filter to the API", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.selectOptions(screen.getByRole("combobox", { name: ${JSON.stringify(filter.label.default)} }), ${JSON.stringify(filterValue)});`);
    push(`    await waitFor(() => expect(lastQuery().get(${JSON.stringify(filter.name)})).toBe(${JSON.stringify(filterValue)}));`);
    push(`  });`);
  }

  if (searches && query.search) {
    push();
    push(`  it("sends the search text to the API", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.type(screen.getByRole("textbox", { name: "Search…" }), "abc");`);
    push(`    await waitFor(() => expect(lastQuery().get(${JSON.stringify(query.search.param)})).toBe("abc"));`);
    push(`  });`);
  }

  if (inBrowser) {
    push();
    push(`  it("loads the list once and works on it in the browser", async () => {`);
    push(`    mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    expect(requests).toHaveLength(1);`);
    push(`  });`);
  }

  if (tree) {
    push();
    push(`  it("nests rows under their parent, and closes a parent", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(screen.getAllByRole("button", { name: /^Collapse / })[0] as HTMLElement);`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(1));`);
    push(`  });`);
  }

  const summed = view.columns.find((column) => column.aggregate && !column.hidden);
  if (has("totals") && summed) {
    // The label says how much the total covers: everything, or only what has been loaded.
    const label = inBrowser ? "Total" : has("virtual-scroll") ? "Total of loaded rows" : "Total of this page";
    push();
    push(`  it("shows a totals row and says what it covers", async () => {`);
    push(`    mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    const totals = document.querySelector("[data-ftg-totals]") as HTMLElement;`);
    push(`    expect(totals.textContent).toContain(${JSON.stringify(label)});`);
    push(`    expect(totals.querySelector('[data-ftg-summary="${summed.name}"]')).not.toBeNull();`);
    push(`  });`);
  }

  const groupable = has("grouping") && inBrowser && !tree ? view.columns.find((column) => column.groupable) : undefined;
  if (groupable) {
    const keys = new Set(
      rows.map((row) => {
        let value: unknown = row;
        for (const part of (groupable.path ?? groupable.name).split(".")) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
        return value === null || value === undefined || value === "" ? "" : String(value);
      }),
    );
    push();
    push(`  it("groups the rows by a column, keeping every row", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.selectOptions(screen.getByRole("combobox", { name: "Group by" }), ${JSON.stringify(groupable.name)});`);
    push(`    await waitFor(() => expect(document.querySelectorAll("[data-ftg-group]")).toHaveLength(${keys.size}));`);
    push(`    expect(dataRows()).toHaveLength(shown);`);
    push(`  });`);
  }

  const dimensions = has("pivot") && inBrowser && !tree ? view.columns.filter((column) => column.groupable) : [];
  if (dimensions.length >= 2) {
    const down = dimensions[0] as (typeof dimensions)[number];
    const keys = new Set(
      rows.map((row) => {
        let value: unknown = row;
        for (const part of (down.path ?? down.name).split(".")) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
        return value === null || value === undefined || value === "" ? "" : String(value);
      }),
    );
    push();
    push(`  it("turns the list into a pivot and back", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(screen.getByRole("button", { name: "Pivot" }));`);
    push(`    // One line per value of the column that goes down the side, and a total at the bottom.`);
    push(`    await waitFor(() => expect(document.querySelectorAll('[data-ftg-pivot] tbody tr')).toHaveLength(${keys.size}));`);
    push(`    expect(document.querySelector("[data-ftg-pivot-totals]")).not.toBeNull();`);
    push(`    await user.click(screen.getByRole("button", { name: "Pivot" }));`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`  });`);
  }

  if (has("row-expand")) {
    push();
    push(`  it("opens a row's details under it", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(screen.getAllByRole("button", { name: "Show details" })[0] as HTMLElement);`);
    push(`    expect(document.querySelector("[data-ftg-detail]")).not.toBeNull();`);
    push(`    expect(dataRows()).toHaveLength(shown);`);
    push(`  });`);
  }

  if (edit && editColumn && query.update) {
    push();
    if (canEdit) {
      const saveRequest = query.update.path.replace(/\{(\w+)\}/g, (_match, name: string) => (params.includes(name) ? "1" : `\${rows[0]?.${query.rowId}}`));
      push(batch ? `  it("edits rows together, shows the changes for review, and sends each changed row to the API", async () => {` : `  it("edits a row in place and sends it to the API", async () => {`);
      push(`    const user = mount();`);
      push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
      push(batch ? `    await user.click(screen.getByRole("button", { name: "Edit rows" }));` : `    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Edit row" }));`);
      push(`    const box = within(dataRows()[0] as HTMLElement).getByRole("textbox", { name: ${JSON.stringify(editColumn.header.default)} });`);
      push(`    await user.clear(box);`);
      push(`    await user.type(box, "Changed");`);
      if (batch) {
        push(`    await user.click(screen.getByRole("button", { name: "Save changes" }));`);
        push(`    // Nothing is sent before the changes were looked at.`);
        push(`    expect(bodies).toHaveLength(0);`);
        push(`    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save changes" }));`);
      } else {
        push(`    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Save row" }));`);
      }
      push(`    await waitFor(() => expect(requests).toContain(\`${edit.operation.method} ${saveRequest}\`));`);
      push(`    expect(bodies.at(-1)).toMatchObject({ ${editColumn.name}: "Changed" });`);
      push(`  });`);
    } else {
      push(`  // The sample row would not pass the endpoint's own validation, so the request cannot be checked as it is.`);
      push(batch ? `  it.todo("edits rows together and sends each changed row to the API");` : `  it.todo("edits a row in place and sends it to the API");`);
    }
  }

  if (canDelete && query.remove) {
    const removeRequest = query.remove.path.replace(/\{(\w+)\}/g, (_match, name: string) => (params.includes(name) ? "1" : `\${rows[0]?.${query.rowId}}`));
    push();
    push(`  it("deletes a row only after it is confirmed", async () => {`);
    push(`    const user = mount();`);
    push(`    await waitFor(() => expect(dataRows()).toHaveLength(shown));`);
    push(`    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Row actions" }));`);
    push(`    await user.click(screen.getByRole("menuitem", { name: ${JSON.stringify(deleteLabel)} }));`);
    push(`    expect(requests.some((entry) => entry.startsWith("DELETE"))).toBe(false);`);
    push(`    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));`);
    push(`    await waitFor(() => expect(requests).toContain(\`DELETE ${removeRequest}\`));`);
    push(`  });`);
  }

  push(`});`);
  push();
  return lines.join("\n");
}
