// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessDef, ColumnView, ModelDef, QueryDef, TableDef, TableFeatureUse } from "../src/core";
import { createStaticPermissions, FtgProvider } from "../src/form";
import { FtgTable, type RowDetailComponent, type RowDetailProps } from "../src/table";
import { buildDisplay, buildForest, entryAt, filterForest, flattenForest, groupRows, measure, sortForest, summarize } from "../src/table/rows";
import { testUi } from "../src/testing";

const message = (text: string) => ({ key: `test.${text}`, default: text });
type Row = Record<string, unknown>;

// ---------------------------------------------------------------- the row logic on its own

describe("grouping rows", () => {
  const status: ColumnView = { name: "status", cell: "badge", header: message("Status"), choices: [{ value: "open", label: message("Open") }, { value: "closed", label: message("Closed") }] };
  const rows: Row[] = [
    { id: 1, status: "closed", city: "Oslo" },
    { id: 2, status: "open", city: "Bern" },
    { id: 3, status: null, city: "Oslo" },
    { id: 4, status: "open", city: "" },
  ];

  it("follows the order of the column's choices and puts rows without a value last", () => {
    const groups = groupRows(rows, status);
    expect(groups.map((group) => [group.key, group.rows.map((row) => row.id)])).toEqual([
      ["open", [2, 4]],
      ["closed", [1]],
      ["", [3]],
    ]);
    // Turned around, the empty group still comes last.
    expect(groupRows(rows, status, true).map((group) => group.key)).toEqual(["closed", "open", ""]);
  });

  it("orders plain values by the value itself", () => {
    const city: ColumnView = { name: "city", cell: "text", header: message("City") };
    expect(groupRows(rows, city).map((group) => group.key)).toEqual(["Bern", "Oslo", ""]);
  });
});

describe("totals of a column", () => {
  const amount = (aggregate: ColumnView["aggregate"]): ColumnView => ({ name: "amount", cell: "number", header: message("Amount"), aggregate });
  const rows: Row[] = [{ amount: 10 }, { amount: 30 }, { amount: null }, { amount: 20 }];

  it("adds, averages, finds the ends and counts, skipping empty values", () => {
    expect(summarize(rows, amount("sum"), undefined)?.parts).toEqual([{ value: 60 }]);
    expect(summarize(rows, amount("avg"), undefined)?.parts).toEqual([{ value: 20 }]);
    expect(summarize(rows, amount("min"), undefined)?.parts).toEqual([{ value: 10 }]);
    expect(summarize(rows, amount("max"), undefined)?.parts).toEqual([{ value: 30 }]);
    expect(summarize(rows, amount("count"), undefined)?.parts).toEqual([{ value: 3 }]);
    expect(summarize(rows, amount(undefined), undefined)).toBeUndefined();
    // Dates have an order too.
    const day: ColumnView = { name: "day", cell: "date", header: message("Day"), aggregate: "max" };
    expect(summarize([{ day: "2026-01-05" }, { day: "2026-03-01" }], day, undefined)?.parts).toEqual([{ value: "2026-03-01" }]);
  });

  it("never adds two currencies together", () => {
    const field = { type: "number" as const, required: true, money: { unit: "major" as const, currencyField: "currency", exponent: 2 } };
    const invoices: Row[] = [
      { amount: 100, currency: "USD" },
      { amount: 50, currency: "EUR" },
      { amount: 25, currency: "USD" },
    ];
    expect(summarize(invoices, amount("sum"), field)?.parts).toEqual([
      { value: 125, currency: "USD" },
      { value: 50, currency: "EUR" },
    ]);
  });

  it("leaves out what a row keeps to itself", () => {
    expect(summarize(rows, amount("sum"), undefined, (row) => row.amount !== 30)?.parts).toEqual([{ value: 30 }]);
  });
});

describe("tree rows", () => {
  const flat: Row[] = [
    { id: "1", name: "Assets", parentId: null },
    { id: "2", name: "Cash", parentId: "1" },
    { id: "3", name: "Bank", parentId: "1" },
    { id: "4", name: "Petty cash", parentId: "2" },
    { id: "5", name: "Lost", parentId: "nowhere" },
  ];
  const names = (nodes: { row: Row; depth: number }[]) => nodes.map((node) => `${"  ".repeat(node.depth)}${node.row.name}`);

  it("builds a tree from rows that name their parent", () => {
    const nodes = flattenForest(buildForest(flat, { parent: "parentId" }, "id"));
    // A row whose parent is not in the list becomes a top-level row instead of disappearing.
    expect(names(nodes)).toEqual(["Assets", "  Cash", "    Petty cash", "  Bank", "Lost"]);
    expect(nodes.map((node) => node.size)).toEqual([3, 1, 0, 0, 0]);
  });

  it("builds a tree from rows that hold their children", () => {
    const nested: Row[] = [{ id: "1", name: "Assets", children: [{ id: "2", name: "Cash", children: [{ id: "4", name: "Petty cash" }] }, { id: "3", name: "Bank" }] }];
    expect(names(flattenForest(buildForest(nested, { children: "children" }, "id")))).toEqual(["Assets", "  Cash", "    Petty cash", "  Bank"]);
  });

  it("shows rows that name each other as parents rather than losing them", () => {
    const loop: Row[] = [
      { id: "a", name: "A", parentId: "b" },
      { id: "b", name: "B", parentId: "a" },
    ];
    expect(flattenForest(buildForest(loop, { parent: "parentId" }, "id")).map((node) => node.row.name).sort()).toEqual(["A", "B"]);
  });

  it("keeps the parents of a match, and sorts each level among itself", () => {
    const forest = buildForest(flat, { parent: "parentId" }, "id");
    expect(names(flattenForest(filterForest(forest, (row) => row.name === "Petty cash")))).toEqual(["Assets", "  Cash", "    Petty cash"]);
    const sorted = sortForest(forest, (a, b) => String(a.name).localeCompare(String(b.name)));
    expect(names(flattenForest(sorted))).toEqual(["Assets", "  Bank", "  Cash", "    Petty cash", "Lost"]);
  });

  it("lists only what is open, and knows where every line sits", () => {
    const nodes = flattenForest(buildForest(flat, { parent: "parentId" }, "id"));
    const ids = nodes.map((node) => String(node.row.id));
    const display = buildDisplay({ count: nodes.length, ids, nodes, isOpen: (key) => key === "r:1", hasDetail: (id) => id === "3" });
    // Assets is open, Cash is closed (so Petty cash is skipped), Bank has its details open.
    expect(display.map((entry) => (entry.kind === "row" ? ids[entry.index] : entry.kind))).toEqual(["1", "2", "3", "detail", "5"]);
    const tops = measure(display, 40, 100);
    expect(tops).toEqual([0, 40, 80, 120, 220, 260]);
    expect(entryAt(tops, 0)).toBe(0);
    expect(entryAt(tops, 119)).toBe(2);
    expect(entryAt(tops, 120)).toBe(3);
    expect(entryAt(tops, 5000)).toBe(4);
  });
});

// ---------------------------------------------------------------- in the table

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
  filters: {},
  response: { itemsPath: "items", totalPath: "total" },
  rowId: "id",
};
const wholeQuery: QueryDef = { ...pagedQuery, pagination: { style: "none" }, response: { itemsPath: "" } };

const statusChoices = [
  { value: "active", label: message("Active") },
  { value: "suspended", label: message("Suspended") },
];

function makeTable(features: (string | TableFeatureUse)[], overrides: Partial<TableDef> = {}): TableDef {
  return {
    format: 1,
    id: "user.list",
    model,
    query: wholeQuery,
    columns: [
      { name: "name", cell: "text", header: message("Name") },
      { name: "email", cell: "email", header: message("Email") },
      { name: "status", cell: "badge", header: message("Status"), choices: statusChoices, groupable: true },
      { name: "salary", cell: "money", header: message("Salary"), aggregate: "sum" },
      { name: "birthDate", cell: "date", header: message("Birth date"), hidden: true },
    ],
    filters: [],
    rowActions: [],
    features: features.map((feature) => (typeof feature === "string" ? { name: feature } : feature)),
    pageSizes: [2, 20, 50],
    pageSize: 20,
    density: "comfortable",
    empty: { title: message("No users yet") },
    ...overrides,
  };
}

/** `count` users: every other one suspended, salaries 0, 1, 2… dollars. */
const users = (count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `u${index + 1}`,
    name: `User ${String(index + 1).padStart(5, "0")}`,
    email: `u${index + 1}@example.com`,
    status: index % 2 ? "suspended" : "active",
    salary: index * 100,
    birthDate: "1990-03-05",
  }));

const wholeBackend = (rows: Row[]) => ({ request: vi.fn(async () => ({ status: 200, data: rows as unknown })) });
const pagedBackend = (rows: Row[]) => ({
  request: vi.fn(async ({ path }: { path: string }) => {
    const url = new URL(path, "http://api.test");
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? rows.length);
    return { status: 200, data: { items: rows.slice(page * size, page * size + size), total: rows.length } as unknown };
  }),
});

type Options = { urlState?: boolean; onUrl?: (search: string) => void; search?: string; rowDetails?: Record<string, RowDetailComponent>; access?: Record<string, AccessDef>; granted?: string[] };

function mount(table: TableDef, backend: { request: (request: { method: string; path: string }) => Promise<{ status: number; data: unknown }> }, options: Options = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <NuqsTestingAdapter searchParams={options.search ?? ""} onUrlUpdate={(event) => options.onUrl?.(event.queryString)} hasMemory>
        <FtgProvider
          ui={testUi}
          apis={{ core: { request: backend.request } }}
          rowDetails={options.rowDetails}
          access={options.access}
          permissions={options.access ? createStaticPermissions(options.granted ?? []) : undefined}
        >
          <FtgTable table={table} urlState={options.urlState} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return { ...view, user: userEvent.setup() };
}

const bodyRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody"));
/** Rows of data: not group headings, details, spacers or the loading rows. */
const dataRows = () => bodyRows().filter((row) => !["group", "detail"].includes(row.getAttribute("data-state") ?? "") && within(row).queryAllByRole("cell").length > 1);
const groupHeadings = () => [...document.querySelectorAll<HTMLElement>("[data-ftg-group]")].map((element) => (element.textContent ?? "").replace(/[▾▸◂]/g, ""));
const totals = () => document.querySelector<HTMLElement>("[data-ftg-totals]");
const names = () => dataRows().map((row) => (row.querySelector("[data-ftg-depth]")?.textContent ?? "").replace(/[▾▸◂]/g, ""));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("the totals row", () => {
  it("adds up one page of a paged API and says so", async () => {
    const table = makeTable(["totals", "pagination"], { query: pagedQuery, pageSize: 2 });
    const { user } = mount(table, pagedBackend(users(5)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    // Two rows of five: $0.00 + $1.00. It is not the total of the list, and does not claim to be.
    expect(totals()?.textContent).toBe("Total of this page$1.00");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(totals()?.textContent).toBe("Total of this page$5.00"));
  });

  it("adds up the whole list when the browser has all of it, whatever the page", async () => {
    const table = makeTable(["search", "totals", "pagination"]);
    const { user } = mount(table, wholeBackend(users(45)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(20));
    // 0 + 1 + … + 44 dollars, though only 20 rows are on this page.
    expect(totals()?.textContent).toBe("Total$990.00");
    await user.type(screen.getByRole("textbox", { name: "Search…" }), "User 0000");
    // Users 1 to 9: 0 + 1 + … + 8.
    await waitFor(() => expect(totals()?.textContent).toBe("Total$36.00"));
  });

  it("names anything that is not a sum, and is not drawn for an empty list", async () => {
    const table = makeTable(["totals"]);
    table.columns = table.columns.map((column) => (column.name === "salary" ? { ...column, aggregate: "avg" } : column.name === "email" ? { ...column, aggregate: "count" } : column));
    const view = mount(table, wholeBackend(users(5)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(5));
    expect(totals()?.querySelector('[data-ftg-summary="email"]')?.textContent).toBe("Count5");
    expect(totals()?.querySelector('[data-ftg-summary="salary"]')?.textContent).toBe("Avg$2.00");
    view.unmount();

    mount(table, wholeBackend([]), { urlState: false });
    await waitFor(() => expect(screen.getByText("No users yet")).toBeTruthy());
    expect(totals()).toBeNull();
  });
});

describe("grouping", () => {
  it("groups by a column from the toolbar, with a count and totals per group", async () => {
    let url = "";
    const table = makeTable(["grouping", "row-selection", "bulk-actions", "totals", "pagination"]);
    const { user } = mount(table, wholeBackend(users(45)), { onUrl: (search) => (url = search) });
    await waitFor(() => expect(dataRows()).toHaveLength(20));
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–20 of 45");
    expect(groupHeadings()).toEqual([]);

    await user.selectOptions(screen.getByRole("combobox", { name: "Group by" }), "status");
    // Every group is on screen at once: pages would cut a group in two.
    await waitFor(() => expect(groupHeadings()).toEqual(["StatusActive(23)", "StatusSuspended(22)"]));
    expect(dataRows()).toHaveLength(45);
    expect(document.querySelector("[data-ftg-range]")).toBeNull();
    expect(document.querySelector("[data-ftg-groups]")?.textContent).toBe("2 groups");
    // The grouping is part of the view, so a link to it opens grouped.
    expect(url).toContain("group=status");

    // Each heading carries its group's own total; the totals row still covers everything.
    const headings = bodyRows().filter((row) => row.getAttribute("data-state") === "group");
    expect(headings[0]?.querySelector('[data-ftg-summary="salary"]')?.textContent).toBe("$506.00");
    expect(headings[1]?.querySelector('[data-ftg-summary="salary"]')?.textContent).toBe("$484.00");
    expect(totals()?.textContent).toBe("Total$990.00");

    // Closing a group hides its rows and keeps its heading.
    await user.click(screen.getByRole("button", { name: "Collapse Active" }));
    expect(dataRows()).toHaveLength(22);
    expect(screen.getByRole("button", { name: "Expand Active" }).getAttribute("aria-expanded")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(dataRows()).toHaveLength(45);
    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(dataRows()).toHaveLength(0);

    // A group's checkbox selects its rows, the closed ones too.
    await user.click(screen.getByRole("checkbox", { name: "Select all rows in Suspended" }));
    expect(screen.getByText("22 selected")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select all rows on this page" }) as HTMLInputElement).indeterminate).toBe(true);

    await user.selectOptions(screen.getByRole("combobox", { name: "Group by" }), "__none");
    await waitFor(() => expect(dataRows()).toHaveLength(20));
    expect(groupHeadings()).toEqual([]);
  });

  it("opens grouped from a shared link, and from a column's own menu", async () => {
    const table = makeTable(["grouping", "view"]);
    const { user } = mount(table, wholeBackend(users(6)), { search: "?group=status" });
    await waitFor(() => expect(groupHeadings()).toEqual(["StatusActive(3)", "StatusSuspended(3)"]));

    await user.click(screen.getByRole("button", { name: "Options for Status" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove grouping" }));
    await waitFor(() => expect(groupHeadings()).toEqual([]));
    await user.click(screen.getByRole("button", { name: "Options for Status" }));
    await user.click(screen.getByRole("menuitem", { name: "Group by this column" }));
    await waitFor(() => expect(groupHeadings()).toHaveLength(2));
    // A column that is not marked groupable does not offer it.
    await user.click(screen.getByRole("button", { name: "Options for Name" }));
    expect(screen.queryByRole("menuitem", { name: "Group by this column" })).toBeNull();
  });

  it("can start grouped and closed, as the table says", async () => {
    const table = makeTable([{ name: "grouping", options: { by: "status", collapsed: true } }]);
    const { user } = mount(table, wholeBackend(users(6)), { urlState: false });
    await waitFor(() => expect(groupHeadings()).toHaveLength(2));
    expect(dataRows()).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Expand Suspended" }));
    expect(dataRows()).toHaveLength(3);
  });

  it("starts a long list with its groups closed, unless the table says otherwise", async () => {
    const long = mount(makeTable([{ name: "grouping", options: { by: "status" } }]), wholeBackend(users(600)), { urlState: false });
    await waitFor(() => expect(groupHeadings()).toEqual(["StatusActive(300)", "StatusSuspended(300)"]));
    // 600 rows drawn at once would be slow; the headings and their totals are enough to start from.
    expect(dataRows()).toHaveLength(0);
    long.unmount();

    mount(makeTable([{ name: "grouping", options: { by: "status", collapsed: false } }]), wholeBackend(users(600)), { urlState: false });
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(5));
  });

  it("draws only the rows in view when a big group is opened, without being asked to", async () => {
    // No virtual-scroll feature on this table: it pages, until it is grouped.
    const table = makeTable(["grouping", "pagination", "totals"]);
    const { user } = mount(table, wholeBackend(users(10000)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(20));
    const scroller = document.querySelector("[data-ftg-scroller]") as HTMLElement;
    // A page of 20 rows is drawn as it is, at its natural height.
    expect(scroller.style.maxHeight).toBe("");

    await user.selectOptions(screen.getByRole("combobox", { name: "Group by" }), "status");
    await waitFor(() => expect(groupHeadings()).toEqual(["StatusActive(5,000)", "StatusSuspended(5,000)"]));
    expect(scroller.style.maxHeight).toBe("");

    // 5,000 rows open at once: a handful are drawn, in a box that scrolls.
    await user.click(screen.getByRole("button", { name: "Expand Active" }));
    expect(dataRows().length).toBeGreaterThan(5);
    expect(dataRows().length).toBeLessThan(40);
    expect(scroller.style.maxHeight).toBe("560px");
    const height = () => bodyRows().reduce((sum, row) => sum + (parseInt(row.style.height, 10) || 0), 0);
    expect(height()).toBe((2 + 5000) * 44);

    Object.defineProperty(scroller, "scrollTop", { value: 4000 * 44, writable: true });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.getByText("User 07999")).toBeTruthy());
    expect(dataRows().length).toBeLessThan(40);

    // Closed again, the table is small and goes back to its natural height.
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    await user.click(await screen.findByRole("button", { name: "Collapse Active" }));
    expect(dataRows()).toHaveLength(0);
    expect(scroller.style.maxHeight).toBe("");
  });

  it("does the same for a whole tree opened at once, and for a long list without pages", async () => {
    const flat = users(3000).map((row, index) => ({ ...row, parentId: index % 3 === 0 ? null : `u${index - (index % 3) + 1}` }));
    const tree = makeTable([{ name: "tree", options: { parent: "parentId", expand: 0 } }]);
    tree.model = { ...model, fields: { ...model.fields, parentId: { type: "string", required: false, nullable: true } } };
    const first = mount(tree, wholeBackend(flat), { urlState: false });
    // 1,000 top-level rows and no pager: already more than a page can hold.
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(5));
    expect(dataRows().length).toBeLessThan(40);
    await first.user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(dataRows().length).toBeLessThan(40);
    const height = () => bodyRows().reduce((sum, row) => sum + (parseInt(row.style.height, 10) || 0), 0);
    expect(height()).toBe(3000 * 44);
    first.unmount();

    mount(makeTable(["view"]), wholeBackend(users(1000)), { urlState: false });
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(5));
    expect(dataRows().length).toBeLessThan(40);
    expect((document.querySelector("[data-ftg-scroller]") as HTMLElement).style.maxHeight).toBe("560px");
  });

  it("is not offered on a paged API, where a page is not the whole list", async () => {
    const table = makeTable(["grouping", "pagination"], { query: pagedQuery });
    mount(table, pagedBackend(users(5)), { search: "?group=status" });
    await waitFor(() => expect(dataRows()).toHaveLength(5));
    expect(screen.queryByRole("combobox", { name: "Group by" })).toBeNull();
    expect(groupHeadings()).toEqual([]);
  });

  it("is taken away with its permission, like any table tool", async () => {
    const access: AccessDef = { format: 1, entity: "user", actions: { grouping: { use: { key: "user.group" } } } };
    const table = makeTable(["grouping"]);
    const view = mount(table, wholeBackend(users(4)), { access: { user: access }, granted: [], urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    expect(screen.queryByRole("combobox", { name: "Group by" })).toBeNull();
    view.unmount();
    mount(table, wholeBackend(users(4)), { access: { user: access }, granted: ["user.group"], urlState: false });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Group by" })).toBeTruthy());
  });
});

describe("tree rows in the table", () => {
  const accountModel: ModelDef = {
    format: 1,
    entity: "account",
    fields: {
      id: { type: "string", required: true },
      name: { type: "string", required: true },
      parentId: { type: "string", required: false, nullable: true },
      balance: { type: "integer", required: true, money: { unit: "minor", currency: "USD", exponent: 2 } },
    },
  };
  const accountColumns: ColumnView[] = [
    { name: "name", cell: "text", header: message("Name") },
    { name: "balance", cell: "money", header: message("Balance"), aggregate: "sum" },
  ];
  const treeTable = (features: (string | TableFeatureUse)[], query: QueryDef, overrides: Partial<TableDef> = {}) =>
    makeTable(features, { id: "account.list", model: accountModel, query: { ...query, entity: "account", id: "listAccounts", path: "/accounts" }, columns: accountColumns, ...overrides });

  // Parents hold the sum of what is under them, as a chart of accounts does.
  const nested: Row[] = [
    {
      id: "a",
      name: "Assets",
      balance: 100000,
      children: [
        { id: "a1", name: "Cash", balance: 40000, children: [{ id: "a1x", name: "Petty cash", balance: 40000, children: [] }] },
        { id: "a2", name: "Bank", balance: 60000, children: [] },
      ],
    },
    { id: "b", name: "Equity", balance: 50000, children: [] },
  ];

  it("nests children under their parent, one level open, and opens and closes with the arrow", async () => {
    const table = treeTable([{ name: "tree", options: { children: "children", expand: 1 } }, "pagination"], pagedQuery);
    const { user } = mount(table, pagedBackend(nested), { urlState: false });
    await waitFor(() => expect(names()).toEqual(["Assets", "Cash", "Bank", "Equity"]));
    const depths = () => dataRows().map((row) => row.querySelector("[data-ftg-depth]")?.getAttribute("data-ftg-depth"));
    expect(depths()).toEqual(["0", "1", "1", "0"]);
    // Pages count top-level rows, not everything under them.
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–2 of 2");
    // Only a row with rows under it gets an arrow.
    expect(within(dataRows()[2]!).queryByRole("button")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Expand Cash" }));
    expect(names()).toEqual(["Assets", "Cash", "Petty cash", "Bank", "Equity"]);
    expect(depths()).toEqual(["0", "1", "2", "1", "0"]);
    await user.click(screen.getByRole("button", { name: "Collapse Assets" }));
    expect(names()).toEqual(["Assets", "Equity"]);
    // Opening it again finds Cash as it was left: open.
    await user.click(screen.getByRole("button", { name: "Expand Assets" }));
    expect(names()).toEqual(["Assets", "Cash", "Petty cash", "Bank", "Equity"]);

    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(names()).toEqual(["Assets", "Equity"]);
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(names()).toHaveLength(5);
  });

  it("selects everything under a parent with it", async () => {
    const table = treeTable([{ name: "tree", options: { children: "children", expand: 0 } }, "row-selection", "bulk-actions"], pagedQuery, {
      rowActions: [{ id: "archive", label: message("Archive"), kind: "custom", bulk: true }],
    });
    const { user } = mount(table, pagedBackend(nested), { urlState: false });
    await waitFor(() => expect(names()).toEqual(["Assets", "Equity"]));
    await user.click(within(dataRows()[0]!).getByRole("checkbox", { name: "Select row" }));
    // Assets, Cash, Petty cash and Bank, though only Assets is on screen.
    expect(screen.getByText("4 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Expand Assets" }));
    expect(dataRows().slice(0, 3).map((row) => (within(row).getByRole("checkbox") as HTMLInputElement).checked)).toEqual([true, true, true]);
    await user.click(within(dataRows()[0]!).getByRole("checkbox", { name: "Select row" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("totals top-level rows unless the table asks for leaves or all", async () => {
    const run = async (of: string | undefined, expected: string) => {
      const table = treeTable([{ name: "tree", options: { children: "children" } }, { name: "totals", options: of ? { of } : {} }], pagedQuery);
      const view = mount(table, pagedBackend(nested), { urlState: false });
      await waitFor(() => expect(totals()?.textContent).toBe(expected));
      view.unmount();
    };
    // Assets + Equity. Adding the children too would count the same money twice.
    await run(undefined, "Total$1,500.00");
    // Petty cash + Bank + Equity.
    await run("leaves", "Total$1,500.00");
    await run("all", "Total$2,900.00");
  });

  it("builds the tree in the browser from a parent field, and searches, sorts and pages it", async () => {
    const flat: Row[] = [
      { id: "1", name: "Assets", parentId: null, balance: 300 },
      { id: "2", name: "Cash", parentId: "1", balance: 100 },
      { id: "3", name: "Bank", parentId: "1", balance: 200 },
      { id: "4", name: "Liabilities", parentId: null, balance: 500 },
      { id: "5", name: "Loans", parentId: "4", balance: 500 },
      { id: "6", name: "Equity", parentId: null, balance: 700 },
    ];
    const table = treeTable([{ name: "tree", options: { parent: "parentId", expand: true } }, "search", "pagination"], wholeQuery, { pageSize: 2 });
    const { user } = mount(table, wholeBackend(flat), { urlState: false });
    // Two top-level rows a page, each with everything under it.
    await waitFor(() => expect(names()).toEqual(["Assets", "Cash", "Bank", "Liabilities", "Loans"]));
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–2 of 3");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()).toEqual(["Equity"]));
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("3–3 of 3");

    // A match is shown with its parents.
    await user.type(screen.getByRole("textbox", { name: "Search…" }), "loan");
    await waitFor(() => expect(names()).toEqual(["Liabilities", "Loans"]));
    await user.clear(screen.getByRole("textbox", { name: "Search…" }));
    await waitFor(() => expect(names()).toHaveLength(5));

    // Sorting orders each level among itself: a child never leaves its parent.
    const header = document.querySelector('thead [data-ftg-column="name"]') as HTMLElement;
    await user.click(within(header).getByRole("button", { name: /^Name/ }));
    await user.click(within(header).getByRole("button", { name: /^Name/ }));
    await waitFor(() => expect(names()).toEqual(["Liabilities", "Loans", "Equity"]));
  });
});

describe("a whole list without a pager", () => {
  it("shows every row, since there is no way to reach a second page", async () => {
    mount(makeTable(["view"]), wholeBackend(users(45)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(45));
  });
});

describe("row details", () => {
  it("opens the hidden columns under a row, in full", async () => {
    const table = makeTable(["row-expand", "view"]);
    const { user } = mount(table, wholeBackend(users(3)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    expect(document.querySelector("[data-ftg-detail]")).toBeNull();

    const arrow = within(dataRows()[1]!).getByRole("button", { name: "Show details" });
    await user.click(arrow);
    const detail = document.querySelector('[data-ftg-detail="u2"]') as HTMLElement;
    // Birth date is the column that is hidden by default.
    expect(detail.textContent).toBe("Birth dateMar 5, 1990");
    expect(within(dataRows()[1]!).getByRole("button", { name: "Hide details" }).getAttribute("aria-expanded")).toBe("true");
    // The panel sits right under its row and is not a row of data.
    expect(bodyRows().map((row) => row.getAttribute("data-state") ?? "row")).toEqual(["row", "row", "detail", "row"]);

    // What is hidden changes; the details follow.
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Email" }));
    expect((document.querySelector('[data-ftg-detail="u2"]') as HTMLElement).textContent).toBe("Emailu2@example.comBirth dateMar 5, 1990");

    await user.click(within(dataRows()[1]!).getByRole("button", { name: "Hide details" }));
    expect(document.querySelector("[data-ftg-detail]")).toBeNull();
  });

  it("draws the columns the table lists, or a component of the project", async () => {
    const listed = makeTable([{ name: "row-expand", options: { columns: ["email", "status"] } }]);
    const first = mount(listed, wholeBackend(users(2)), { urlState: false });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await first.user.click(within(dataRows()[0]!).getByRole("button", { name: "Show details" }));
    expect((document.querySelector("[data-ftg-detail]") as HTMLElement).textContent).toBe("Emailu1@example.comStatusActive");
    first.unmount();

    const History = ({ row }: RowDetailProps) => <p>History of {String(row.name)}</p>;
    const slotted = makeTable([{ name: "row-expand", options: { slot: "user.history" } }]);
    const second = mount(slotted, wholeBackend(users(2)), { urlState: false, rowDetails: { "user.history": History } });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await second.user.click(within(dataRows()[1]!).getByRole("button", { name: "Show details" }));
    expect((document.querySelector("[data-ftg-detail]") as HTMLElement).textContent).toBe("History of User 00002");
  });

  it("keeps a value the row hides out of the details too", async () => {
    const access: AccessDef = { format: 1, entity: "user", fields: { birthDate: { view: { key: "user.birth" }, recordScoped: true } } };
    const rows = users(2).map((row, index) => ({ ...row, capabilities: { fields: { birthDate: { view: index === 0 } } } }));
    const { user } = mount(makeTable(["row-expand"]), wholeBackend(rows), { urlState: false, access: { user: access }, granted: ["user.birth"] });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(dataRows()[0]!).getByRole("button", { name: "Show details" }));
    await user.click(within(dataRows()[1]!).getByRole("button", { name: "Show details" }));
    expect((document.querySelector('[data-ftg-detail="u1"]') as HTMLElement).textContent).toBe("Birth dateMar 5, 1990");
    expect((document.querySelector('[data-ftg-detail="u2"]') as HTMLElement).textContent).toBe("Birth date—");
  });
});

describe("stage 2 under virtual scrolling", () => {
  it("draws only what is in view of 10,000 grouped rows, with details open", async () => {
    const table = makeTable([{ name: "virtual-scroll", options: { height: 440 } }, { name: "grouping", options: { by: "status", collapsed: true } }, { name: "row-expand", options: { height: 100 } }, "totals", "row-count"]);
    const { user } = mount(table, wholeBackend(users(10000)), { urlState: false });
    await waitFor(() => expect(groupHeadings()).toEqual(["StatusActive(5,000)", "StatusSuspended(5,000)"]));
    expect(dataRows()).toHaveLength(0);
    // The totals cover all 10,000 rows, drawn or not: 0 + 1 + … + 9,999 dollars.
    expect(totals()?.textContent).toBe("Total$49,995,000.00");

    await user.click(screen.getByRole("button", { name: "Expand Active" }));
    expect(dataRows().length).toBeGreaterThan(5);
    expect(dataRows().length).toBeLessThan(30);

    // A details panel has a known height, so the scrollbar stays the size of the whole list.
    await user.click(within(dataRows()[0]!).getByRole("button", { name: "Show details" }));
    const height = () => bodyRows().reduce((sum, row) => sum + (parseInt(row.style.height, 10) || 0), 0);
    // Two headings, 5,000 open rows of 44px and one panel of 100px.
    expect(height()).toBe(2 * 44 + 5000 * 44 + 100);

    const scroller = document.querySelector("[data-ftg-scroller]") as HTMLElement;
    Object.defineProperty(scroller, "scrollTop", { value: 3000 * 44, writable: true });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.getByText("User 05999")).toBeTruthy());
    expect(dataRows().length).toBeLessThan(30);
    expect(height()).toBe(2 * 44 + 5000 * 44 + 100);
  });
});
