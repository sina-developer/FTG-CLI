// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelDef, QueryDef, TableDef } from "../src/core";
import { FtgProvider } from "../src/form";
import { FtgTable } from "../src/table";
import { csvCell } from "../src/table-features/export/feature";
import { reconcile } from "../src/table/preferences";
import { buildRequestPath, processInBrowser, readRows } from "../src/table/query";
import { initialState } from "../src/table/state";
import { testUi } from "../src/testing";

const message = (text: string) => ({ key: `test.${text}`, default: text });

const model: ModelDef = {
  format: 1,
  entity: "user",
  fields: {
    id: { type: "string", required: true },
    name: { type: "string", required: true },
    email: { type: "string", required: true, format: "email" },
    status: { type: "enum", required: true, values: ["active", "suspended"] },
    salary: { type: "integer", required: false, money: { unit: "minor", currency: "USD", exponent: 2 } },
    birthDate: { type: "date", required: false },
  },
};

const pagedQuery: QueryDef = {
  format: 1,
  id: "listUsers",
  api: "core",
  entity: "user",
  kind: "list",
  method: "GET",
  path: "/users",
  pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 0 },
  sort: { param: "sort", fields: { name: { asc: "name", desc: "-name" }, salary: { desc: "-salary" } } },
  filters: { status: { type: "enum", required: false, values: ["active", "suspended"], field: "status" } },
  search: { param: "q" },
  response: { itemsPath: "items", totalPath: "total" },
  rowId: "id",
  remove: { operationId: "deleteUser", path: "/users/{id}" },
};

const ALL_FEATURES = ["search", "filters", "view", "refresh", "export", "column-resize", "column-reorder", "column-pin", "row-selection", "bulk-actions", "pagination"];

function makeTable(overrides: Partial<TableDef> = {}, featureNames: string[] = ALL_FEATURES): TableDef {
  return {
    format: 1,
    id: "user.list",
    model,
    query: pagedQuery,
    columns: [
      { name: "name", cell: "text", header: message("Name") },
      { name: "email", cell: "email", header: message("Email") },
      { name: "status", cell: "badge", header: message("Status"), choices: [{ value: "active", label: message("Active") }, { value: "suspended", label: message("Suspended") }] },
      { name: "salary", cell: "money", header: message("Salary") },
      { name: "birthDate", cell: "date", header: message("Birth date"), hidden: true },
    ],
    filters: [{ name: "status", control: "select", label: message("Status"), choices: [{ value: "active", label: message("Active") }, { value: "suspended", label: message("Suspended") }] }],
    rowActions: [
      { id: "edit", label: message("Edit"), kind: "navigate", to: "/users/{id}/edit" },
      { id: "delete", label: message("Delete"), kind: "delete", destructive: true, bulk: true },
    ],
    features: featureNames.map((name) => ({ name })),
    pageSizes: [2, 20, 50],
    pageSize: 2,
    density: "comfortable",
    empty: { title: message("No users yet") },
    ...overrides,
  };
}

/** A pretend backend with paging, sorting, search, a status filter and delete. */
function makeBackend(count = 5) {
  let users = Array.from({ length: count }, (_, index) => ({
    id: `u${index + 1}`,
    name: ["Sara", "Omid", "Lena", "Amir", "Zoe"][index % 5] + (index >= 5 ? ` ${index + 1}` : ""),
    email: `user${index + 1}@example.com`,
    status: index % 2 === 0 ? "active" : "suspended",
    salary: (index + 1) * 100000,
    birthDate: "1990-03-05",
  }));
  const requests: string[] = [];
  const request = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    requests.push(`${method} ${path}`);
    const url = new URL(path, "http://api.test");
    if (method === "DELETE") {
      const id = url.pathname.split("/").pop();
      if (id === "u2") return { status: 409, data: null };
      users = users.filter((user) => user.id !== id);
      return { status: 204, data: null };
    }
    let list = [...users];
    const q = url.searchParams.get("q");
    if (q) list = list.filter((user) => user.name.toLowerCase().includes(q.toLowerCase()));
    const email = url.searchParams.get("email");
    if (email) list = list.filter((user) => user.email.includes(email));
    const status = url.searchParams.get("status");
    if (status) list = list.filter((user) => user.status === status);
    const sort = url.searchParams.get("sort");
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "-name") list.sort((a, b) => b.name.localeCompare(a.name));
    if (sort === "-salary") list.sort((a, b) => b.salary - a.salary);
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? list.length);
    return { status: 200, data: { items: list.slice(page * size, page * size + size), total: list.length } };
  });
  return { request, requests };
}

type Backend = { request: (request: { method: string; path: string }) => Promise<{ status: number; data: unknown }>; requests: string[] };

function mount(table: TableDef, backend: Backend = makeBackend(), options: { navigate?: (href: string) => void; urlState?: boolean; onUrl?: (search: string) => void; search?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <NuqsTestingAdapter searchParams={options.search ?? ""} onUrlUpdate={(event) => options.onUrl?.(event.queryString)} hasMemory>
        <FtgProvider ui={testUi} apis={{ core: { request: backend.request } }} navigate={options.navigate}>
          <FtgTable table={table} urlState={options.urlState} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return { ...view, backend, user: userEvent.setup() };
}

const bodyRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody"));
const names = () => bodyRows().map((row) => within(row).getAllByRole("cell")[1]?.textContent);
const headers = () => screen.getAllByRole("columnheader").map((header) => header.querySelector("[data-ftg-column]")?.getAttribute("data-ftg-column")).filter(Boolean);

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("requests", () => {
  it("speaks the API's own paging, sorting and filter language", () => {
    const table = makeTable();
    const state = { ...initialState(table), page: 3, size: 20, sort: "-name", search: "sa", filters: { status: "active" } };
    expect(buildRequestPath(pagedQuery, state)).toBe("/users?page=2&size=20&sort=-name&q=sa&status=active");
    // A sort the API does not offer is never sent.
    expect(buildRequestPath(pagedQuery, { ...state, sort: "salary" })).toBe("/users?page=2&size=20&q=sa&status=active");
    const offset: QueryDef = { ...pagedQuery, pagination: { style: "offset", offsetParam: "offset", limitParam: "limit" } };
    expect(buildRequestPath(offset, { ...initialState(table), page: 3, size: 20 })).toBe("/users?offset=40&limit=20");
    const oneBased: QueryDef = { ...pagedQuery, pagination: { style: "page", pageParam: "p", base: 1 } };
    expect(buildRequestPath(oneBased, initialState(table))).toBe("/users?p=1");
  });

  it("reads rows from an envelope or a bare array", () => {
    expect(readRows(pagedQuery, { items: [{ id: 1 }], total: 9 })).toEqual({ rows: [{ id: 1 }], total: 9 });
    expect(readRows({ ...pagedQuery, response: { itemsPath: "" } }, [{ id: 1 }])).toEqual({ rows: [{ id: 1 }] });
    expect(readRows(pagedQuery, null)).toEqual({ rows: [] });
  });
});

describe("<FtgTable> on a paged API", () => {
  it("shows the first page with formatted cells", async () => {
    const { backend } = mount(makeTable());
    expect(screen.getByText("Loading…")).toBeTruthy();
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    expect(backend.requests).toEqual(["GET /users?page=0&size=2"]);
    const first = within(bodyRows()[0]!);
    expect(first.getByRole("link", { name: "user1@example.com" }).getAttribute("href")).toBe("mailto:user1@example.com");
    expect(first.getByText("Active").hasAttribute("data-badge")).toBe(true);
    // Minor units from the API are shown as an amount.
    expect(first.getByText("$1,000.00")).toBeTruthy();
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–2 of 5");
    // A column the schema hides by default is not drawn.
    expect(headers()).toEqual(["name", "email", "status", "salary"]);
  });

  it("pages, and keeps the view in the URL", async () => {
    const urls: string[] = [];
    const { user, backend } = mount(makeTable(), makeBackend(), { onUrl: (search) => urls.push(search) });
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()).toEqual(["Lena", "Amir"]));
    expect(urls.at(-1)).toBe("?page=2");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()).toEqual(["Zoe"]));
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("5–5 of 5");
    expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(true);
    expect(backend.requests.at(-1)).toBe("GET /users?page=2&size=2");
  });

  it("opens on the view a shared URL describes", async () => {
    const { backend } = mount(makeTable(), makeBackend(), { search: "?page=2&sort=-name&status=active" });
    await waitFor(() => expect(names()).toEqual(["Lena"]));
    expect(backend.requests).toEqual(["GET /users?page=1&size=2&sort=-name&status=active"]);
  });

  it("sorts through the API and only where the API can", async () => {
    const { user, backend } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    const header = (name: string) => screen.getAllByRole("columnheader").find((cell) => cell.querySelector(`[data-ftg-column="${name}"]`))!;
    await user.click(within(header("name")).getByRole("button", { name: /^Name/ }));
    await waitFor(() => expect(names()).toEqual(["Amir", "Lena"]));
    expect(header("name").getAttribute("aria-sort")).toBe("ascending");
    await user.click(within(header("name")).getByRole("button", { name: /^Name/ }));
    await waitFor(() => expect(names()).toEqual(["Zoe", "Sara"]));
    expect(backend.requests.at(-1)).toBe("GET /users?page=0&size=2&sort=-name");
    await user.click(within(header("name")).getByRole("button", { name: /^Name/ }));
    await waitFor(() => expect(header("name").getAttribute("aria-sort")).toBe("none"));
    // Email has no sort in the spec: its header is plain text, not a button.
    expect(within(header("email")).queryByRole("button", { name: /^Email/ })).toBeNull();
    expect(header("email").getAttribute("aria-sort")).toBeNull();
    // Salary can only be sorted descending, so the first click goes straight there.
    await user.click(within(header("salary")).getByRole("button", { name: /^Salary/ }));
    await waitFor(() => expect(backend.requests.at(-1)).toBe("GET /users?page=0&size=2&sort=-salary"));
  });

  it("searches and filters, going back to the first page", async () => {
    const { user, backend } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()).toEqual(["Lena", "Amir"]));

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "suspended");
    await waitFor(() => expect(names()).toEqual(["Omid", "Amir"]));
    expect(backend.requests.at(-1)).toBe("GET /users?page=0&size=2&status=suspended");

    await user.type(screen.getByRole("textbox", { name: "Search…" }), "am");
    await waitFor(() => expect(names()).toEqual(["Amir"]));
    // Typing is debounced: one request for the word, not one per letter.
    expect(backend.requests.filter((entry) => entry.includes("q=")).length).toBe(1);

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
  });

  it("shows empty and error states with a way out", async () => {
    mount(makeTable(), makeBackend(0));
    expect(await screen.findByText("No users yet")).toBeTruthy();
    cleanup();

    let fail = true;
    const backend = makeBackend();
    const original = backend.request.getMockImplementation()!;
    backend.request.mockImplementation(async (request) => (fail ? { status: 500, data: null } : original(request)));
    const { user } = mount(makeTable(), backend);
    expect(await screen.findByText("Could not load the data.")).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
  });
});

describe("row actions", () => {
  it("navigates to the edit page of the row", async () => {
    const navigate = vi.fn();
    const { user } = mount(makeTable(), makeBackend(), { navigate });
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    await user.click(within(bodyRows()[1]!).getByRole("button", { name: "Row actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(navigate).toHaveBeenCalledWith("/users/u2/edit");
  });

  it("deletes after a confirmation and reloads the list", async () => {
    const { user, backend } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    await user.click(within(bodyRows()[0]!).getByRole("button", { name: "Row actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete this record?")).toBeTruthy();
    // Nothing is deleted until it is confirmed.
    expect(backend.requests.some((entry) => entry.startsWith("DELETE"))).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(names()).toEqual(["Omid", "Lena"]));
    expect(backend.requests).toContain("DELETE /users/u1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("deletes the selected rows in bulk and reports the ones that failed", async () => {
    const { user, backend } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    expect(screen.queryByText(/selected/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
    await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Delete" }));
    expect(within(screen.getByRole("dialog")).getByText("Delete 2 records?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    // u2 is refused by the backend: it stays, and the table says one failed.
    expect(await screen.findByText("1 could not be deleted. Try again.")).toBeTruthy();
    await waitFor(() => expect(names()).toEqual(["Omid", "Lena"]));
    expect(backend.requests.filter((entry) => entry.startsWith("DELETE"))).toEqual(["DELETE /users/u1", "DELETE /users/u2"]);
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("does not offer delete when the API has no DELETE endpoint", async () => {
    const { user } = mount(makeTable({ query: { ...pagedQuery, remove: undefined } }));
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    await user.click(within(bodyRows()[0]!).getByRole("button", { name: "Row actions" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit"]);
  });
});

describe("the user's own layout", () => {
  const stored = () => JSON.parse(window.localStorage.getItem("ftg.table.user.list") ?? "null");

  it("shows and hides columns from the View menu and remembers it", async () => {
    const { user, unmount } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Email" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Birth date" }));
    expect(headers()).toEqual(["name", "status", "salary", "birthDate"]);
    // A calendar day is shown as written, whatever the timezone.
    expect(within(bodyRows()[0]!).getByText("Mar 5, 1990")).toBeTruthy();
    expect(stored().hidden).toEqual(["email"]);

    // The same person coming back gets the same table.
    unmount();
    mount(makeTable());
    await waitFor(() => expect(headers()).toEqual(["name", "status", "salary", "birthDate"]));
  });

  it("moves, pins and hides a column from its header menu, and resets", async () => {
    const { user } = mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    const open = (label: string) => user.click(screen.getByRole("button", { name: `Options for ${label}` }));

    await open("Status");
    await user.click(screen.getByRole("menuitem", { name: "Move left" }));
    expect(headers()).toEqual(["name", "status", "email", "salary"]);

    await open("Salary");
    await user.click(screen.getByRole("menuitem", { name: "Pin column" }));
    // A pinned column goes to the start and sticks there.
    expect(headers()).toEqual(["salary", "name", "status", "email"]);
    const pinned = screen.getAllByRole("columnheader").find((cell) => cell.querySelector('[data-ftg-column="salary"]'))!;
    expect(pinned.style.position).toBe("sticky");
    expect(stored().pinned).toEqual(["salary"]);

    await open("Name");
    await user.click(screen.getByRole("menuitem", { name: "Hide column" }));
    expect(headers()).toEqual(["salary", "status", "email"]);

    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Compact rows" }));
    expect(stored().density).toBe("compact");
    await user.click(screen.getByRole("menuitem", { name: "Reset layout" }));
    expect(headers()).toEqual(["name", "email", "status", "salary"]);
    // Back to the default: nothing left to remember.
    expect(stored()).toBeNull();
  });

  it("keeps every column's options button at that column's own trailing edge", async () => {
    mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    // A number column is no exception: a button at its leading edge would sit beside the previous column's.
    for (const name of ["name", "email", "status", "salary"]) {
      const cell = document.querySelector(`thead [data-ftg-column="${name}"]`) as HTMLElement;
      expect(cell.className).not.toContain("flex-row-reverse");
      expect(cell.lastElementChild?.getAttribute("aria-label")).toMatch(/^Options for /);
    }
  });

  it("resizes a column by dragging its edge", async () => {
    mount(makeTable());
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));
    const header = screen.getAllByRole("columnheader").find((cell) => cell.querySelector('[data-ftg-column="name"]'))!;
    expect(header.style.width).toBe("200px");
    const handle = within(header).getByRole("separator", { name: "Resize Name" });
    // The edge is drawn all the time, not only under the pointer.
    expect(handle.querySelector("[data-ftg-column-edge]")?.className).toMatch(/(^| )bg-border( |$)/);
    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(document, { clientX: 260 });
    fireEvent.mouseUp(document, { clientX: 260 });
    await waitFor(() => expect(header.style.width).toBe("260px"));
    expect(stored().widths).toEqual({ name: 260 });
    fireEvent.doubleClick(handle);
    await waitFor(() => expect(header.style.width).toBe("200px"));
  });

  it("fits a remembered layout to a table that has changed since", () => {
    const table = makeTable();
    const fitted = reconcile(table, { hidden: ["email", "gone"], order: ["salary", "gone", "name"], widths: { name: 300, gone: 50 }, pinned: ["gone"], density: "compact" });
    // Columns that no longer exist are dropped; new ones take the place the schema gives them.
    expect(fitted).toEqual({ hidden: ["email"], order: ["salary", "email", "status", "name", "birthDate"], widths: { name: 300 }, pinned: [], density: "compact" });
  });
});

describe("features are chosen per table", () => {
  it("draws only what the table lists", async () => {
    mount(makeTable({}, ["pagination"]));
    await waitFor(() => expect(names().length).toBe(2));
    expect(document.querySelector("[data-ftg-toolbar]")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    // No View menu means no way to bring a column back, so hiding is not offered either.
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    expect(screen.getByRole("button", { name: "Next page" })).toBeTruthy();
  });

  it("accepts a project feature by name, like a project widget", async () => {
    const client = new QueryClient();
    const backend = makeBackend();
    const table = makeTable({ features: [{ name: "row-total", options: { slot: "footer", label: "Rows here" } }] });
    render(
      <QueryClientProvider client={client}>
        <FtgProvider
          ui={testUi}
          apis={{ core: { request: backend.request } }}
          tableFeatures={{ "row-total": ({ runtime, options }) => <output>{`${String(options.label)}: ${runtime.rows.length}`}</output> }}
        >
          <FtgTable table={table} urlState={false} />
        </FtgProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Rows here: 2")).toBeTruthy();
  });

  it("searches one column from the toolbar, through the text filter the API has for it", async () => {
    const query: QueryDef = { ...pagedQuery, filters: { ...pagedQuery.filters, email: { type: "string", required: false, field: "email" } } };
    const table = makeTable(
      { query, filters: [...makeTable().filters, { name: "email", control: "text", label: message("Email") }] },
      ["filters", "column-search", "row-selection", "pagination"],
    );
    const { user, backend } = mount(table);
    await waitFor(() => expect(names()).toEqual(["Sara", "Omid"]));

    // Everything that narrows the list is on the toolbar; nothing is drawn under the headers.
    expect(document.querySelectorAll("thead tr")).toHaveLength(1);
    expect(document.querySelector("thead input:not([type=checkbox]), thead select")).toBeNull();
    const picker = screen.getByRole("combobox", { name: "Search in" });
    expect([...picker.querySelectorAll("option")].map((option) => option.textContent).filter(Boolean)).toEqual(["All columns", "Email"]);
    // The Email filter is the column search's to offer, so it is not a second box among the filters.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();

    await user.selectOptions(picker, "Email");
    await user.type(screen.getByRole("textbox", { name: "Search Email" }), "user3");
    await waitFor(() => expect(names()).toEqual(["Lena"]));
    expect(backend.requests.at(-1)).toBe("GET /users?page=0&size=2&email=user3");

    // Picking another target carries the text over instead of leaving two searches running.
    await user.selectOptions(picker, "All columns");
    await waitFor(() => expect(backend.requests.at(-1)).toBe("GET /users?page=0&size=2&q=user3"));
  });

  it("exports what is on screen, and defuses spreadsheet formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", now')).toBe('"say ""hi"", now"');
    expect(csvCell("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(csvCell("+49 123")).toBe("'+49 123");
    expect(csvCell("@handle")).toBe("'@handle");
  });
});

describe("a list the API returns whole", () => {
  const wholeQuery: QueryDef = { ...pagedQuery, pagination: { style: "none" }, sort: undefined, search: undefined, filters: {}, response: { itemsPath: "" } };
  const wholeBackend = (count: number) => {
    const rows = Array.from({ length: count }, (_, index) => ({ id: `u${index + 1}`, name: `User ${String(index + 1).padStart(5, "0")}`, email: `u${index + 1}@example.com`, status: index % 2 ? "suspended" : "active", salary: index * 100 }));
    const request = vi.fn(async () => ({ status: 200, data: rows }));
    return { request, requests: [] as string[] };
  };

  it("sorts, searches and pages in the browser with one request", async () => {
    const table = makeTable({ query: wholeQuery, filters: [], pageSize: 20 }, ["column-search", "pagination"]);
    const backend = wholeBackend(45);
    const { user } = mount(table, backend);
    await waitFor(() => expect(bodyRows().length).toBe(20));
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–20 of 45");

    // Any visible column can be searched, because the browser has all the rows.
    const picker = screen.getByRole("combobox", { name: "Search in" });
    expect([...picker.querySelectorAll("option")].map((option) => option.textContent).filter(Boolean)).toEqual(["All columns", "Name", "Email", "Status", "Salary"]);
    await user.type(screen.getByRole("textbox", { name: "Search…" }), "u4");
    await waitFor(() => expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–7 of 7"));
    await user.selectOptions(picker, "Status");
    const box = screen.getByRole("textbox", { name: "Search Status" });
    await user.clear(box);
    await user.type(box, "susp");
    // Searching a choice column matches its label as well as its value.
    await waitFor(() => expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–20 of 22"));
    expect(backend.request).toHaveBeenCalledTimes(1);

    const state = { ...initialState(table), sort: "-name", size: 3 };
    const processed = processInBrowser(table, (await backend.request()).data as Record<string, unknown>[], state);
    expect(processed.rows.map((row) => row.name)).toEqual(["User 00045", "User 00044", "User 00043"]);
    expect(processed.total).toBe(45);
  });

  it("scrolls 10,000 rows by drawing only the ones in view", async () => {
    const table = makeTable({ query: wholeQuery, filters: [] }, ["virtual-scroll", "row-count", "row-selection"]);
    table.features = [{ name: "virtual-scroll", options: { height: 440 } }, { name: "row-count" }, { name: "row-selection" }];
    mount(table, wholeBackend(10000), { urlState: false });
    await waitFor(() => expect(document.querySelector("[data-ftg-row-count]")?.textContent).toBe("10,000 rows"));

    const drawn = () => bodyRows().filter((row) => within(row).queryAllByRole("cell").length > 1);
    // 440px of 44px rows is 10 in view, plus a few either side.
    expect(drawn().length).toBeLessThan(30);
    expect(within(drawn()[0]!).getByText("User 00001")).toBeTruthy();

    const scroller = document.querySelector("[data-ftg-scroller]") as HTMLElement;
    expect(scroller.style.maxHeight).toBe("440px");
    // Far down the list: still a handful of rows, now around row 5,000.
    Object.defineProperty(scroller, "scrollTop", { value: 5000 * 44, writable: true });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.getByText("User 05001")).toBeTruthy());
    expect(drawn().length).toBeLessThan(30);
    expect(screen.queryByText("User 00001")).toBeNull();
    // The spacers keep the scrollbar the size of the whole list.
    const spacers = bodyRows().filter((row) => within(row).queryAllByRole("cell").length === 1).map((row) => parseInt(row.style.height, 10));
    expect(spacers.reduce((sum, height) => sum + height, 0) + drawn().length * 44).toBe(10000 * 44);
  });

  it("loads a paged API page after page while scrolling", async () => {
    const backend = makeBackend(120);
    const table = makeTable({ pageSize: 50, pageSizes: [50] }, ["virtual-scroll", "row-count"]);
    table.features = [{ name: "virtual-scroll", options: { height: 440 } }, { name: "row-count" }];
    mount(table, backend, { urlState: false });
    await waitFor(() => expect(document.querySelector("[data-ftg-row-count]")?.textContent).toBe("50 of 120 rows loaded"));
    expect(backend.requests).toEqual(["GET /users?page=0&size=50"]);

    const scroller = document.querySelector("[data-ftg-scroller]") as HTMLElement;
    Object.defineProperty(scroller, "scrollTop", { value: 45 * 44, writable: true });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(document.querySelector("[data-ftg-row-count]")?.textContent).toBe("100 of 120 rows loaded"));
    Object.defineProperty(scroller, "scrollTop", { value: 95 * 44, writable: true });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(document.querySelector("[data-ftg-row-count]")?.textContent).toBe("120 rows"));
    expect(backend.requests).toEqual(["GET /users?page=0&size=50", "GET /users?page=1&size=50", "GET /users?page=2&size=50"]);
  });
});
