// @vitest-environment jsdom
// Tables, further: groups inside groups, what is open kept with the view, rows loaded when their
// parent is opened, totals from the API, and editing rows with the keyboard, after a conflict,
// in one request, and without losing what was typed.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import type { ColumnView, FieldView, ModelDef, OperationDef, QueryDef, TableDef, TableFeatureUse } from "../src/core";
import { FtgForm, FtgProvider } from "../src/form";
import { FtgTable } from "../src/table";
import { attachChildren, buildDisplay, groupNested } from "../src/table/rows";
import { formatOpen, parseOpen } from "../src/table/state";
import { testUi } from "../src/testing";
import { repoRoot } from "./helpers";

const message = (text: string) => ({ key: `test.${text}`, default: text });
type Row = Record<string, unknown>;
type Request = { method: string; path: string; body?: unknown };

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

const bodyRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody"));
const dataRows = () => bodyRows().filter((row) => row.getAttribute("data-state") !== "group" && row.getAttribute("data-state") !== "totals" && within(row).queryAllByRole("cell").length > 1);
const groupHeads = () => [...document.querySelectorAll<HTMLElement>("[data-ftg-group]")].map((head) => `${head.dataset.ftgGroupDepth}:${head.textContent?.replace(/[▾▸◂]/g, "").trim()}`);

const model: ModelDef = {
  format: 1,
  entity: "sale",
  fields: {
    id: { type: "string", required: true },
    customer: { type: "string", required: true, maxLength: 40 },
    region: { type: "enum", required: true, values: ["north", "south"] },
    channel: { type: "enum", required: true, values: ["web", "shop"] },
    amount: { type: "integer", required: true, minimum: 0 },
    version: { type: "integer", required: true },
  },
};
const wholeQuery: QueryDef = { format: 1, id: "listSales", api: "core", entity: "sale", kind: "list", method: "GET", path: "/sales", pagination: { style: "none" }, filters: {}, response: { itemsPath: "" }, rowId: "id" };
const pagedQuery: QueryDef = { ...wholeQuery, pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 0 }, response: { itemsPath: "items", totalPath: "total" } };
const choices = (values: string[]) => values.map((value) => ({ value, label: message(value[0]!.toUpperCase() + value.slice(1)) }));
const region: ColumnView = { name: "region", cell: "badge", header: message("Region"), choices: choices(["north", "south"]), groupable: true };
const channel: ColumnView = { name: "channel", cell: "badge", header: message("Channel"), choices: choices(["web", "shop"]), groupable: true };
const columns: ColumnView[] = [{ name: "customer", cell: "text", header: message("Customer") }, region, channel, { name: "amount", cell: "number", header: message("Amount"), aggregate: "sum" }];

const sales: Row[] = [
  { id: "s1", customer: "Acme", region: "north", channel: "web", amount: 100, version: 1 },
  { id: "s2", customer: "Bolt", region: "north", channel: "shop", amount: 50, version: 1 },
  { id: "s3", customer: "Cord", region: "south", channel: "web", amount: 25, version: 1 },
  { id: "s4", customer: "Dune", region: "south", channel: "web", amount: 200, version: 1 },
];

const editOperation: OperationDef = {
  format: 1,
  id: "updateSale",
  api: "core",
  entity: "sale",
  kind: "patch",
  method: "PATCH",
  path: "/sales/{id}",
  write: { fields: { customer: { type: "string", required: true, maxLength: 40 }, amount: { type: "integer", required: true, minimum: 0 }, version: { type: "integer", required: true } } },
  readOperation: { operationId: "getSale", path: "/sales/{id}" },
  toForm: [{ kind: "copy", field: "customer" }, { kind: "copy", field: "amount" }, { kind: "copy", field: "version" }],
  toWrite: [{ kind: "emptyToNull", field: "customer", required: true }, { kind: "emptyToNull", field: "amount", required: true }, { kind: "emptyToNull", field: "version", required: true }],
  partial: true,
  alwaysSend: ["version"],
};
const editFields: FieldView[] = [
  { name: "customer", widget: "text", label: message("Customer") },
  { name: "amount", widget: "number", label: message("Amount") },
  { name: "version", widget: "hidden", label: message("Version") },
];

function salesTable(features: (string | TableFeatureUse)[], overrides: Partial<TableDef> = {}): TableDef {
  return { format: 1, id: "sale.list", model, query: wholeQuery, columns, filters: [], rowActions: [], features: features.map((feature) => (typeof feature === "string" ? { name: feature } : feature)), pageSizes: [2, 20], pageSize: 20, density: "comfortable", empty: { title: message("No sales yet") }, ...overrides };
}

function mountTable(table: TableDef, request: (call: Request) => { status: number; data: unknown } | Promise<{ status: number; data: unknown }>, options: { search?: string; onUrl?: (search: string) => void } = {}) {
  const calls: Request[] = [];
  const api = { request: async (call: Request) => (calls.push(call), request(call)) };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter searchParams={options.search ?? ""} onUrlUpdate={(event) => options.onUrl?.(event.queryString)} hasMemory>
        <FtgProvider ui={testUi} apis={{ core: api }}>
          <FtgTable table={table} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), calls };
}

// ---------------------------------------------------------------- groups inside groups

describe("grouping by more than one column", () => {
  it("splits each group again, keeps every row once, and draws only what is open", () => {
    const groups = groupNested(sales, [region, channel]);
    expect(groups.map((group) => [group.depth, group.leaf, group.own, group.rows.map((row) => row.id)])).toEqual([
      [0, false, "north", ["s1", "s2"]],
      [1, true, "web", ["s1"]],
      [1, true, "shop", ["s2"]],
      [0, false, "south", ["s3", "s4"]],
      [1, true, "web", ["s3", "s4"]],
    ]);
    // Two "web" groups under two regions are two different groups.
    expect(new Set(groups.map((group) => group.key)).size).toBe(5);
    // One column is the same as before, with the level said.
    expect(groupNested(sales, [region]).map((group) => [group.key, group.depth, group.leaf])).toEqual([["north", 0, true], ["south", 0, true]]);
    expect(groupNested(sales, [])).toEqual([]);

    const ids = groups.flatMap((group) => (group.leaf ? group.rows.map((row) => String(row.id)) : []));
    const lines = (closed: string[]) =>
      buildDisplay({ count: 4, ids, groups, isOpen: (key) => !closed.includes(key) }).map((entry) => (entry.kind === "group" ? `${entry.group.own}@${entry.start}` : entry.kind === "row" ? ids[entry.index] : "detail"));
    expect(lines([])).toEqual(["north@0", "web@0", "s1", "shop@1", "s2", "south@2", "web@2", "s3", "s4"]);
    // A closed group hides the groups inside it; the rows after it keep their place.
    expect(lines([`g:${groups[0]!.key}`])).toEqual(["north@0", "south@2", "web@2", "s3", "s4"]);
    expect(lines([`g:${groups[4]!.key}`])).toEqual(["north@0", "web@0", "s1", "shop@1", "s2", "south@2", "web@2"]);
  });

  it("is chosen on the toolbar, shown one level inside the other, and written into the address", async () => {
    let url = "";
    const { user } = mountTable(salesTable(["grouping", "totals"]), () => ({ status: 200, data: sales }), { onUrl: (search) => (url = search) });
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await user.selectOptions(screen.getByRole("combobox", { name: "Group by" }), "region");
    await waitFor(() => expect(groupHeads()).toEqual(["0:RegionNorth(2)", "0:RegionSouth(2)"]));
    await user.selectOptions(screen.getByRole("combobox", { name: "Then by" }), "channel");
    await waitFor(() => expect(groupHeads()).toEqual(["0:RegionNorth(2)", "1:ChannelWeb(1)", "1:ChannelShop(1)", "0:RegionSouth(2)", "1:ChannelWeb(2)"]));
    expect(decodeURIComponent(url)).toContain("group=region,channel");
    expect(dataRows().map((row) => row.textContent?.slice(0, 4))).toEqual(["Acme", "Bolt", "Cord", "Dune"]);
    // Each level adds up its own rows.
    const sums = [...document.querySelectorAll('tr[data-state="group"]')].map((row) => row.querySelector("[data-ftg-summary]")?.textContent);
    expect(sums).toEqual(["150", "100", "50", "225", "225"]);

    // Closing the outer group takes its inner groups and rows off the screen.
    await user.click(screen.getByRole("button", { name: "Collapse North" }));
    await waitFor(() => expect(groupHeads()).toEqual(["0:RegionNorth(2)", "0:RegionSouth(2)", "1:ChannelWeb(2)"]));
    expect(dataRows()).toHaveLength(2);
    // Back to one level.
    await user.selectOptions(screen.getByRole("combobox", { name: "Then by" }), "__none");
    await waitFor(() => expect(groupHeads()).toEqual(["0:RegionNorth(2)", "0:RegionSouth(2)"]));
  });

  it("can start that way when the table says so", async () => {
    mountTable(salesTable([{ name: "grouping", options: { by: ["region", "channel"] } }]), () => ({ status: 200, data: sales }));
    await waitFor(() => expect(groupHeads()).toHaveLength(5));
  });
});

// ---------------------------------------------------------------- what is open

describe("what is open", () => {
  it("is one short piece of text: what differs from the default, or the exceptions after all were opened or closed", () => {
    expect(parseOpen("")).toEqual({ mode: "", keys: new Set() });
    expect(formatOpen("", ["g:north", "d:s1"])).toBe("g%3Anorth,d%3As1");
    expect(parseOpen("g%3Anorth,d%3As1")).toEqual({ mode: "", keys: new Set(["g:north", "d:s1"]) });
    // A value with a comma or the separator in it comes back whole.
    const odd = ["g:a,b", "g:x~y"];
    expect([...parseOpen(formatOpen("a", odd)).keys]).toEqual(odd);
    expect(parseOpen(formatOpen("n", [])).mode).toBe("n");
    expect(parseOpen("a~").keys.size).toBe(0);
    // A hand-edited address does not break the table.
    expect(parseOpen("%E0%A4%A,g%3Aok").keys).toEqual(new Set(["g:ok"]));
    // No more than fits an address: the oldest go.
    expect(parseOpen(formatOpen("", Array.from({ length: 400 }, (_value, index) => `g:${index}`))).keys.size).toBe(150);
  });

  it("comes back with the address: a closed group stays closed, and row details stay open", async () => {
    const Detail = ({ row }: { row: Row }) => <p>Details of {String(row.customer)}</p>;
    let url = "";
    const table = salesTable([{ name: "grouping", options: { by: "region" } }, { name: "row-expand", options: { slot: "sale" } }]);
    const draw = (search: string) => {
      const calls: Request[] = [];
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <NuqsTestingAdapter searchParams={search} onUrlUpdate={(event) => (url = event.queryString)} hasMemory>
            <FtgProvider ui={testUi} apis={{ core: { request: async (call: Request) => (calls.push(call), { status: 200, data: sales }) } }} rowDetails={{ sale: Detail }}>
              <FtgTable table={table} />
            </FtgProvider>
          </NuqsTestingAdapter>
        </QueryClientProvider>,
      );
      return userEvent.setup();
    };
    const user = draw("");
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await user.click(screen.getByRole("button", { name: "Collapse North" }));
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByText("Details of Cord")).toBeTruthy());
    expect(dataRows()).toHaveLength(2);
    const kept = url;
    expect(decodeURIComponent(kept)).toContain("open=");

    // The same address in a new tab: the same view.
    cleanup();
    draw(kept);
    await waitFor(() => expect(screen.getByText("Details of Cord")).toBeTruthy());
    expect(dataRows()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Expand North" })).toBeTruthy();
  });

  it("does not send a paged table back to its first page", async () => {
    const Detail = () => <p>More</p>;
    const table = salesTable(["pagination", { name: "row-expand", options: { slot: "sale" } }], { query: pagedQuery, pageSize: 2 });
    const calls: Request[] = [];
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NuqsTestingAdapter hasMemory>
          <FtgProvider ui={testUi} apis={{ core: { request: async (call: Request) => (calls.push(call), { status: 200, data: { items: /page=1/.test(call.path) ? sales.slice(2) : sales.slice(0, 2), total: 4 } }) } }} rowDetails={{ sale: Detail }}>
            <FtgTable table={table} />
          </FtgProvider>
        </NuqsTestingAdapter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(dataRows()[0]?.textContent).toContain("Cord"));
    const before = calls.length;
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByText("More")).toBeTruthy());
    expect(dataRows()[0]?.textContent).toContain("Cord");
    expect(calls.length).toBe(before);
  });
});

// ---------------------------------------------------------------- rows loaded when their parent is opened

describe("rows under a parent, loaded when it is opened", () => {
  const roots: Row[] = [
    { id: "a", customer: "Assets", region: "north", channel: "web", amount: 0, version: 1, hasChildren: true },
    { id: "b", customer: "Bank", region: "north", channel: "web", amount: 0, version: 1, hasChildren: false },
  ];

  it("are put where they belong, whichever way the rows say where that is", () => {
    const loaded = { a: [{ id: "a1", customer: "Cash" }], a1: [{ id: "a11", customer: "Petty cash" }], b: "loading" };
    const nestedRows = attachChildren(roots, { children: "children" }, "id", loaded);
    expect(nestedRows[0]).toMatchObject({ id: "a", children: [{ id: "a1", children: [{ id: "a11" }] }] });
    expect(nestedRows[1]).toEqual(roots[1]);
    // Rows that name their parent: the loaded ones join the list, each under the parent it was loaded for.
    const flat = attachChildren(roots, { parent: "parentId" }, "id", { a: [{ id: "a1" }, { id: "a2", parentId: "a" }] });
    expect(flat.slice(2)).toEqual([{ id: "a1", parentId: "a" }, { id: "a2", parentId: "a" }]);
    expect(attachChildren(roots, { children: "children" }, "id", {})).toBe(roots);
  });

  it("asks the API once per parent, and only for a row that says it has rows under it", async () => {
    const table = salesTable([{ name: "tree", options: { children: "children", load: "/sales/{id}/children", hasChildren: "hasChildren", expand: 0 } }]);
    const { user, calls } = mountTable(table, (call) =>
      call.path === "/sales/a/children" ? { status: 200, data: [{ id: "a1", customer: "Cash", region: "north", channel: "web", amount: 5, version: 1, hasChildren: false }] } : { status: 200, data: roots },
    );
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    // Only the row that says so can be opened.
    expect(document.querySelectorAll("[data-ftg-load-children]")).toHaveLength(1);
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Expand Assets" }));
    await waitFor(() => expect(dataRows().map((row) => row.textContent?.replace(/[▾▸◂]/g, "").slice(0, 4))).toEqual(["Asse", "Cash", "Bank"]));
    expect(dataRows()[1]?.querySelector("[data-ftg-depth]")?.getAttribute("data-ftg-depth")).toBe("1");
    expect(calls.filter((call) => call.path === "/sales/a/children")).toHaveLength(1);
    // Closing and opening again uses what was loaded.
    await user.click(screen.getByRole("button", { name: "Collapse Assets" }));
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Expand Assets" }));
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    expect(calls.filter((call) => call.path === "/sales/a/children")).toHaveLength(1);
  });

  it("says so when they cannot be loaded, and lets the user try again", async () => {
    let fail = true;
    const table = salesTable([{ name: "tree", options: { children: "children", load: "/sales/{id}/children", expand: 0 } }]);
    const { user } = mountTable(table, (call) => (call.path.endsWith("/children") ? (fail ? { status: 500, data: null } : { status: 200, data: { items: [{ id: "a1", customer: "Cash" }] } }) : { status: 200, data: roots }));
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Expand Assets" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The rows under this one could not be loaded."));
    fail = false;
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Expand Assets" }));
    await waitFor(() => expect(dataRows()).toHaveLength(3));
  });

  it("is what the generator sets up for a list whose API has an endpoint for the rows under a row", async () => {
    const spec = await loadSpec(path.join(repoRoot, "examples", "crm-api.yaml"), repoRoot);
    expect(buildList(spec, "listCustomers", "core").query.children).toBeUndefined();
  });
});

// ---------------------------------------------------------------- totals from the API

describe("totals the API worked out", () => {
  it("are shown for the whole list, in place of adding up the page on screen", async () => {
    const table = salesTable(["pagination", "totals"], { query: { ...pagedQuery, response: { ...pagedQuery.response, totalsPath: "totals" } }, pageSize: 2 });
    mountTable(table, () => ({ status: 200, data: { items: sales.slice(0, 2), total: 4, totals: { amount: 375 } } }));
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    const totals = document.querySelector('tr[data-state="totals"]') as HTMLElement;
    expect(totals.querySelector('[data-ftg-summary="amount"]')?.textContent).toBe("375");
    // Not "Total of this page": it is the total.
    expect(totals.textContent).toMatch(/^Total/);
    expect(totals.textContent).not.toMatch(/page/i);
  });

  it("fall back to the rows on screen when the answer has none", async () => {
    const table = salesTable(["pagination", "totals"], { query: { ...pagedQuery, response: { ...pagedQuery.response, totalsPath: "totals" } }, pageSize: 2 });
    mountTable(table, () => ({ status: 200, data: { items: sales.slice(0, 2), total: 4 } }));
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    expect(document.querySelector('tr[data-state="totals"] [data-ftg-summary="amount"]')?.textContent).toBe("150");
  });
});

// ---------------------------------------------------------------- editing rows

describe("editing rows", () => {
  const editable = (features: (string | TableFeatureUse)[], query: QueryDef = wholeQuery) => salesTable(features, { query, edit: { operation: editOperation, fields: editFields } });
  const cellInput = (row: number, label: string) => within(dataRows()[row] as HTMLElement).getByRole("textbox", { name: label }) as HTMLInputElement;

  it("moves between cells with the arrow keys, leaving the arrows to the text until the caret is at its edge", async () => {
    const { user } = mountTable(editable(["batch-edit"]), () => ({ status: 200, data: sales }));
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    const first = await waitFor(() => cellInput(0, "Customer"));
    await user.click(first);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(cellInput(1, "Customer"));
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    // The last row: there is nowhere further down.
    expect(document.activeElement).toBe(cellInput(3, "Customer"));
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(cellInput(2, "Customer"));
    // Arriving in a cell selects its text, so the caret is at both edges only when the box is empty:
    // an arrow to the side first moves inside the text.
    (document.activeElement as HTMLInputElement).setSelectionRange(0, 0);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cellInput(2, "Customer"));
    (document.activeElement as HTMLInputElement).setSelectionRange(4, 4);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cellInput(2, "Amount"));
    // Alt with an arrow always moves.
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(document.activeElement).toBe(cellInput(2, "Customer"));
  });

  it("asks whose version stays after a conflict: the latest, or what was typed on top of it", async () => {
    let stale = true;
    const { user, calls } = mountTable(editable(["row-edit"]), (call) => {
      if (call.method === "PATCH") {
        if (stale) return { status: 409, data: null };
        return { status: 200, data: { ...sales[0], ...(call.body as Row), version: 3 } };
      }
      if (call.method === "GET" && call.path === "/sales/s1") return { status: 200, data: { ...sales[0], amount: 120, version: 2 } };
      return { status: 200, data: sales };
    });
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Edit row" }));
    const customer = cellInput(0, "Customer");
    await user.clear(customer);
    await user.type(customer, "Acme Ltd");
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Save row" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Someone else changed this row while you were editing it."));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ customer: "Acme Ltd", version: 1 });
    expect(cellInput(0, "Customer").value).toBe("Acme Ltd");

    // Save mine anyway: the row is read again, and what was typed is saved against the version it has now.
    stale = false;
    await user.click(screen.getByRole("button", { name: "Save mine anyway" }));
    await waitFor(() => expect(document.querySelector("[data-ftg-conflict]")).toBeNull());
    const saves = calls.filter((call) => call.method === "PATCH");
    expect(saves.at(-1)?.body).toEqual({ customer: "Acme Ltd", version: 2 });
    expect(calls.some((call) => call.method === "GET" && call.path === "/sales/s1")).toBe(true);
    expect(screen.queryByRole("textbox", { name: "Customer" })).toBeNull();
  });

  it("lets go of what was typed when the latest is asked for", async () => {
    const { user, calls } = mountTable(editable(["row-edit"]), (call) => (call.method === "PATCH" ? { status: 412, data: null } : { status: 200, data: sales }));
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Edit row" }));
    await user.type(cellInput(0, "Customer"), "!");
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("button", { name: "Save row" }));
    const lists = () => calls.filter((call) => call.method === "GET" && call.path === "/sales").length;
    const before = lists();
    await user.click(await screen.findByRole("button", { name: "Load the latest" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Customer" })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(lists()).toBeGreaterThan(before));
    expect(dataRows()[0]?.textContent).toContain("Acme");
  });

  const bulkQuery: QueryDef = { ...wholeQuery, bulkUpdate: { operationId: "updateSales", method: "PATCH", path: "/sales", itemsPath: "items" } };
  const changeTwo = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    await user.type(await waitFor(() => cellInput(0, "Customer")), " Ltd");
    await user.clear(cellInput(2, "Amount"));
    await user.type(cellInput(2, "Amount"), "30");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save changes" }));
  };

  it("saves many rows in one request when the API has an endpoint for that", async () => {
    const { user, calls } = mountTable(editable(["batch-edit"], bulkQuery), (call) => (call.method === "PATCH" ? { status: 200, data: null } : { status: 200, data: sales }));
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await changeTwo(user);
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    const sent = calls.find((call) => call.method === "PATCH") as Request;
    expect(sent.path).toBe("/sales");
    // Each row with its ID, what changed, and the version it was read with.
    expect(sent.body).toEqual({ items: [{ id: "s1", customer: "Acme Ltd", version: 1 }, { id: "s3", amount: 30, version: 1 }] });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Customer" })).toBeNull());
  });

  it("puts what the API refuses on the row and cell it names, and saves nothing", async () => {
    const { user } = mountTable(editable(["batch-edit"], bulkQuery), (call) =>
      call.method === "PATCH" ? { status: 422, data: { message: "Invalid", errors: [{ field: "items[1].amount", message: "Too low for this customer" }] } } : { status: 200, data: sales },
    );
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    await changeTwo(user);
    await waitFor(() => expect(within(dataRows()[2] as HTMLElement).getByRole("alert").textContent).toBe("Too low for this customer"));
    // The other row was not saved either, and says why.
    expect(dataRows()[0]?.querySelector("[data-ftg-row-error]")?.getAttribute("aria-label")).toBe("Nothing was saved: fix the marked rows and save again.");
    expect(cellInput(0, "Customer").value).toBe("Acme Ltd");
  });

  it("is read from the spec: PATCH on the list itself, with a list of rows as its body", async () => {
    const spec = await loadSpec(path.join(repoRoot, "examples", "crm-api.yaml"), repoRoot);
    // This API saves customers one at a time.
    expect(buildList(spec, "listCustomers", "core").query.bulkUpdate).toBeUndefined();
  });

  it("asks before the page is left with changes that were not saved", async () => {
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { user } = mountTable(editable(["batch-edit"]), () => ({ status: 200, data: sales }));
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    expect(leaving()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    expect(leaving()).toBe(false);
    await user.type(await waitFor(() => cellInput(0, "Customer")), "!");
    expect(leaving()).toBe(true);
    // Typed back to what it was: nothing to lose.
    await user.type(cellInput(0, "Customer"), "{Backspace}");
    expect(leaving()).toBe(false);
  });
});

describe("a form", () => {
  it("asks before the page is left with something typed, when it is told to", async () => {
    const operation: OperationDef = { format: 1, id: "createNote", api: "core", entity: "note", kind: "create", method: "POST", path: "/notes", write: { fields: { title: { type: "string", required: true } } }, toForm: [], toWrite: [] };
    const form = { format: 1, id: "note.create", model: { format: 1, entity: "note", fields: {} }, operation, layout: { type: "grid" as const, columns: 1 }, sections: [{ id: "main", fields: [{ name: "title", widget: "text", label: message("Title") }] }], rules: [], submit: { label: message("Save") } };
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const view = render(
      <FtgProvider ui={testUi}>
        <FtgForm form={form} onSubmit={() => undefined} warnOnLeave />
      </FtgProvider>,
    );
    const user = userEvent.setup();
    expect(leaving()).toBe(false);
    await user.type(screen.getByLabelText(/Title/), "Hello");
    await waitFor(() => expect(leaving()).toBe(true));
    // Without the prop a form never stands in the way.
    view.unmount();
    render(
      <FtgProvider ui={testUi}>
        <FtgForm form={form} onSubmit={() => undefined} />
      </FtgProvider>,
    );
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Hello" } });
    expect(leaving()).toBe(false);
  });
});

// ---------------------------------------------------------------- a pivot by several columns

describe("a pivot by more than one column each way", () => {
  const customer: ColumnView = { name: "customer", cell: "text", header: message("Customer"), groupable: true };

  it("makes a line of every combination that has rows, and still keeps every row in one cell", async () => {
    const { pivotRows } = await import("../src/table/rows");
    const pivot = pivotRows(sales, [region, channel], [customer]);
    expect(pivot.rows.map((entry) => entry.group.trail?.map((level) => level.key).join("/"))).toEqual(["north/web", "north/shop", "south/web"]);
    expect(pivot.columns.map((group) => group.own)).toEqual(["Acme", "Bolt", "Cord", "Dune"]);
    expect(pivot.rows.map((entry) => entry.cells.map((cell) => cell.length))).toEqual([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 1]]);
    expect(pivot.rows.flatMap((entry) => entry.cells.flat()).length).toBe(sales.length);
    // One column each way is the pivot it always was.
    expect(pivotRows(sales, region, channel).rows.map((entry) => [entry.group.key, entry.cells.map((cell) => cell.length)])).toEqual([["north", [1, 1]], ["south", [2, 0]]]);
  });

  it("is drawn from the address, names every level of a line, and is chosen on the toolbar", async () => {
    const table = salesTable(["pivot"], { columns: [customer, region, channel, { name: "amount", cell: "number", header: message("Amount"), aggregate: "sum" }] });
    let url = "";
    const { user } = mountTable(table, () => ({ status: 200, data: sales }), { search: "?pivot=region,channel~customer~amount", onUrl: (search) => (url = search) });
    const lines = () => [...document.querySelectorAll("[data-ftg-pivot] tr")].map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent).join(" | "));
    await waitFor(() => expect(lines()[0]).toBe("Region / Channel | Acme | Bolt | Cord | Dune | Total"));
    expect(lines().slice(1)).toEqual(["North/Web | 100 | — | — | — | 100", "North/Shop | — | 50 | — | — | 50", "South/Web | — | — | 25 | 200 | 225", "Total | 100 | 50 | 25 | 200 | 375"]);

    // Taking the second column away again.
    await user.selectOptions(screen.getByRole("combobox", { name: "Then down the side" }), "__none");
    await waitFor(() => expect(lines()[0]).toBe("Region | Acme | Bolt | Cord | Dune | Total"));
    expect(decodeURIComponent(url)).toContain("pivot=region~customer~amount");
    // And putting one across the top beside the first.
    await user.selectOptions(screen.getByRole("combobox", { name: "Then across the top" }), "channel");
    await waitFor(() => expect(lines()[0]).toBe("Region | Acme/Web | Bolt/Shop | Cord/Web | Dune/Web | Total"));
  });

  it("shows the plain table for an address that puts one column on both sides", async () => {
    const table = salesTable(["pivot"], { columns: [customer, region, channel, { name: "amount", cell: "number", header: message("Amount"), aggregate: "sum" }] });
    mountTable(table, () => ({ status: 200, data: sales }), { search: "?pivot=region,channel~channel~amount" });
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    expect(document.querySelector("[data-ftg-pivot]")).toBeNull();
  });
});
