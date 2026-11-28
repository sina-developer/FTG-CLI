// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTableView, editFor } from "../src/cli/gen/table";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import type { AccessDef, ColumnView, ModelDef, QueryDef, TableDef, TableFeatureUse } from "../src/core";
import { createStaticPermissions, FtgProvider } from "../src/form";
import { FtgTable } from "../src/table";
import { defaultPivot, formatPivot, parsePivot } from "../src/table/pivot";
import { pivotRows } from "../src/table/rows";
import { testUi } from "../src/testing";
import { exampleSpec, repoRoot } from "./helpers";

const message = (text: string) => ({ key: `test.${text}`, default: text });
type Row = Record<string, unknown>;

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

const bodyRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody"));
const dataRows = () => bodyRows().filter((row) => within(row).queryAllByRole("cell").length > 1);
const rowOf = (index: number) => dataRows()[index] as HTMLElement;

// ---------------------------------------------------------------- pivot

const model: ModelDef = {
  format: 1,
  entity: "sale",
  fields: {
    id: { type: "string", required: true },
    customer: { type: "string", required: true },
    region: { type: "enum", required: true, values: ["north", "south"] },
    channel: { type: "enum", required: true, values: ["web", "shop", "phone"] },
    paid: { type: "boolean", required: true },
    amount: { type: "integer", required: true, money: { unit: "minor", currency: "USD", exponent: 2 } },
  },
};
const wholeQuery: QueryDef = { format: 1, id: "listSales", api: "core", entity: "sale", kind: "list", method: "GET", path: "/sales", pagination: { style: "none" }, filters: {}, response: { itemsPath: "" }, rowId: "id" };
const pagedQuery: QueryDef = { ...wholeQuery, pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 0 }, response: { itemsPath: "items", totalPath: "total" } };
const choices = (values: string[]) => values.map((value) => ({ value, label: message(value[0]!.toUpperCase() + value.slice(1)) }));
const region: ColumnView = { name: "region", cell: "badge", header: message("Region"), choices: choices(["north", "south"]), groupable: true };
const channel: ColumnView = { name: "channel", cell: "badge", header: message("Channel"), choices: choices(["web", "shop", "phone"]), groupable: true };

function salesTable(features: (string | TableFeatureUse)[], overrides: Partial<TableDef> = {}): TableDef {
  return {
    format: 1,
    id: "sale.list",
    model,
    query: wholeQuery,
    columns: [{ name: "customer", cell: "text", header: message("Customer") }, region, channel, { name: "paid", cell: "boolean", header: message("Paid"), groupable: true }, { name: "amount", cell: "money", header: message("Amount"), aggregate: "sum" }],
    filters: [],
    rowActions: [],
    features: features.map((feature) => (typeof feature === "string" ? { name: feature } : feature)),
    pageSizes: [2, 20],
    pageSize: 20,
    density: "comfortable",
    empty: { title: message("No sales yet") },
    ...overrides,
  };
}

// Six sales: north sells on the web and by phone, south in the shop and on the web. Nobody in the south sells by phone.
const sales: Row[] = [
  { id: "s1", customer: "Acme", region: "north", channel: "web", paid: true, amount: 10000 },
  { id: "s2", customer: "Bolt", region: "north", channel: "web", paid: false, amount: 5000 },
  { id: "s3", customer: "Cord", region: "north", channel: "phone", paid: true, amount: 2500 },
  { id: "s4", customer: "Dune", region: "south", channel: "shop", paid: true, amount: 20000 },
  { id: "s5", customer: "Echo", region: "south", channel: "web", paid: true, amount: 1000 },
  { id: "s6", customer: "Fern", region: "south", channel: "shop", paid: false, amount: 4000 },
];

function mountSales(table: TableDef, options: { search?: string; onUrl?: (search: string) => void; rows?: Row[]; paged?: boolean } = {}) {
  const rows = options.rows ?? sales;
  const request = vi.fn(async () => ({ status: 200, data: (options.paged ? { items: rows, total: rows.length } : rows) as unknown }));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter searchParams={options.search ?? ""} onUrlUpdate={(event) => options.onUrl?.(event.queryString)} hasMemory>
        <FtgProvider ui={testUi} apis={{ core: { request } }}>
          <FtgTable table={table} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

/** The pivot as text: one line per row, cells separated by " | ". */
const pivotText = () => [...document.querySelectorAll("[data-ftg-pivot] tr")].map((row) => [...row.querySelectorAll("th, td")].map((cellElement) => cellElement.textContent).join(" | "));

describe("a pivot, worked out", () => {
  it("splits the rows two ways, keeping every row in exactly one cell", () => {
    const pivot = pivotRows(sales, region, channel);
    expect(pivot.columns.map((group) => group.key)).toEqual(["web", "shop", "phone"]);
    expect(pivot.rows.map((entry) => [entry.group.key, entry.cells.map((cellRows) => cellRows.map((row) => row.id))])).toEqual([
      ["north", [["s1", "s2"], [], ["s3"]]],
      ["south", [["s5"], ["s4", "s6"], []]],
    ]);
  });

  it("is written into the URL as one short piece of text", () => {
    expect(formatPivot({ rows: "region", columns: "channel", value: "amount" })).toBe("region~channel~amount");
    expect(parsePivot("region~channel~#count")).toEqual({ rows: "region", columns: "channel", value: "#count" });
    expect(parsePivot("")).toBeUndefined();
    expect(parsePivot("region~channel")).toBeUndefined();
    // The first two columns that can be grouped by, and the first column with a total.
    expect(defaultPivot(salesTable(["pivot"]))).toEqual({ rows: "region", columns: "channel", value: "amount" });
    expect(defaultPivot(salesTable([{ name: "pivot", options: { rows: "paid", value: "#count" } }]))).toEqual({ rows: "paid", columns: "region", value: "#count" });
  });
});

describe("the pivot view", () => {
  it("swaps the rows for a summary with totals both ways, and back", async () => {
    let url = "";
    const user = mountSales(salesTable(["search", "pivot", "pagination"]), { onUrl: (search) => (url = search) });
    await waitFor(() => expect(dataRows()).toHaveLength(6));
    expect(document.querySelector("[data-ftg-pivot]")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Pivot" }));
    await waitFor(() =>
      expect(pivotText()).toEqual([
        "Region | Web | Shop | Phone | Total",
        "North | $150.00 | — | $25.00 | $175.00",
        // Nobody in the south sells by phone: the cell is empty, not zero.
        "South | $10.00 | $240.00 | — | $250.00",
        "Total | $160.00 | $240.00 | $25.00 | $425.00",
      ]),
    );
    // A summary of every row has no pages, and the view is part of the link.
    expect(document.querySelector("[data-ftg-range]")).toBeNull();
    expect(url).toContain("pivot=region~channel~amount");

    // The search still narrows what is summarized.
    await user.type(screen.getByRole("textbox", { name: "Search…" }), "Bolt");
    // One sale is left: north, on the web.
    await waitFor(() => expect(pivotText()).toEqual(["Region | Web | Total", "North | $50.00 | $50.00", "Total | $50.00 | $50.00"]));
    await user.clear(screen.getByRole("textbox", { name: "Search…" }));

    await user.click(screen.getByRole("button", { name: "Pivot" }));
    // The cleared search is applied after a short pause, so the rows are given time to come back.
    await waitFor(() => expect(dataRows()).toHaveLength(6), { timeout: 4000 });
    expect(document.querySelector("[data-ftg-range]")?.textContent).toBe("1–6 of 6");
  });

  it("lets the user choose what goes where, and counts rows when asked", async () => {
    const user = mountSales(salesTable(["pivot"]));
    await waitFor(() => expect(dataRows()).toHaveLength(6));
    await user.click(screen.getByRole("button", { name: "Pivot" }));
    await waitFor(() => expect(pivotText()).toHaveLength(4));

    await user.selectOptions(screen.getByRole("combobox", { name: "Values" }), "#count");
    await waitFor(() => expect(pivotText()).toEqual(["Region | Web | Shop | Phone | Total", "North | 2 | — | 1 | 3", "South | 1 | 2 | — | 3", "Total | 3 | 2 | 1 | 6"]));

    await user.selectOptions(screen.getByRole("combobox", { name: "Columns" }), "paid");
    await waitFor(() => expect(pivotText()[0]).toBe("Region | Yes | No | Total"));
    // Picking the column that is already across the top swaps the two.
    await user.selectOptions(screen.getByRole("combobox", { name: "Rows" }), "paid");
    await waitFor(() => expect(pivotText()).toEqual(["Paid | North | South | Total", "Yes | 2 | 2 | 4", "No | 1 | 1 | 2", "Total | 3 | 3 | 6"]));
    expect([...screen.getByRole("combobox", { name: "Values" }).querySelectorAll("option")].map((option) => option.textContent).filter(Boolean)).toEqual(["Values: Sum of Amount", "Values: Count of rows"]);
  });

  it("opens from a link, and ignores a link that names what the table does not have", async () => {
    mountSales(salesTable(["pivot"]), { search: "?pivot=channel~region~%23count" });
    await waitFor(() => expect(pivotText()[0]).toBe("Channel | North | South | Total"));
    cleanup();
    mountSales(salesTable(["pivot"]), { search: "?pivot=customer~region~amount" });
    await waitFor(() => expect(dataRows()).toHaveLength(6));
    expect(document.querySelector("[data-ftg-pivot]")).toBeNull();
  });

  it("can be what the table opens with", async () => {
    mountSales(salesTable([{ name: "pivot", options: { on: true, rows: "channel", columns: "region" } }]));
    await waitFor(() => expect(pivotText()[0]).toBe("Channel | North | South | Total"));
  });

  it("is not offered where it would mislead: one page of a paged API, or fewer than two columns to pivot by", async () => {
    mountSales(salesTable(["pivot", "pagination"], { query: pagedQuery }), { paged: true, search: "?pivot=region~channel~amount" });
    await waitFor(() => expect(dataRows()).toHaveLength(6));
    expect(screen.queryByRole("button", { name: "Pivot" })).toBeNull();
    expect(document.querySelector("[data-ftg-pivot]")).toBeNull();
    cleanup();

    const oneWay = salesTable(["pivot"]);
    oneWay.columns = oneWay.columns.map((column) => (column.name === "region" ? column : { ...column, groupable: undefined }));
    mountSales(oneWay);
    await waitFor(() => expect(dataRows()).toHaveLength(6));
    expect(screen.queryByRole("button", { name: "Pivot" })).toBeNull();
  });
});

// ---------------------------------------------------------------- editing many rows at once

const IRAN = "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11";
const GERMANY = "5c9d2d1a-3b7e-4e55-8f43-0a1c2b3d4e5f";
const countries = async () => [
  { value: IRAN, label: "Iran" },
  { value: GERMANY, label: "Germany" },
];
const people = (): Row[] => [
  { id: "u1", firstName: "Sara", lastName: "Ahmadi", email: "sara@example.com", phone: null, status: "active", birthDate: "1990-03-05", country: { id: IRAN, name: "Iran" }, salary: 250000, createdAt: "2026-01-01T00:00:00Z", version: 3 },
  { id: "u2", firstName: "Omid", lastName: "Karimi", email: "omid@example.com", phone: "+989121234567", status: "suspended", birthDate: null, country: { id: GERMANY, name: "Germany" }, salary: 180000, createdAt: "2026-01-02T00:00:00Z", version: 1 },
  { id: "u3", firstName: "Lena", lastName: "Meyer", email: "lena@example.com", phone: null, status: "active", birthDate: null, country: { id: GERMANY, name: "Germany" }, salary: 90000, createdAt: "2026-01-03T00:00:00Z", version: 7 },
];

async function usersTable(features: string[] = ["batch-edit", "pagination"], overrides: Partial<TableDef> = {}): Promise<TableDef> {
  const spec = await loadSpec(exampleSpec, repoRoot);
  const list = buildList(spec, "listUsers", "core");
  const view = buildTableView(list, "list-users", features, editFor(spec, list, "core"));
  return {
    format: 1,
    id: view.id,
    model: list.model,
    query: list.query,
    columns: view.columns,
    filters: view.filters,
    rowActions: [],
    features: view.features,
    pageSizes: view.pageSizes,
    pageSize: view.pageSize,
    density: "comfortable",
    empty: view.empty,
    ...(view.edit ? { edit: { operation: view.edit.operation, fields: view.edit.fields } } : {}),
    ...overrides,
  };
}

type Reply = { status: number; data: unknown };
function backend(rows: Row[], refuse?: (id: string, body: Row) => Reply | undefined) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const request = vi.fn(async (call: { method: string; path: string; body?: unknown }): Promise<Reply> => {
    requests.push(call);
    const url = new URL(call.path, "http://api.test");
    if (call.method === "GET") {
      const page = Number(url.searchParams.get("page") ?? 0);
      const size = Number(url.searchParams.get("size") ?? rows.length);
      return { status: 200, data: structuredClone({ items: rows.slice(page * size, page * size + size), total: rows.length }) };
    }
    const id = url.pathname.split("/").pop() as string;
    const body = call.body as Row;
    const refused = refuse?.(id, body);
    if (refused) return refused;
    const index = rows.findIndex((row) => row.id === id);
    rows[index] = { ...rows[index], ...body, country: { id: body.countryId, name: body.countryId === IRAN ? "Iran" : "Germany" }, version: Number(body.version) + 1 };
    return { status: 200, data: structuredClone(rows[index]) };
  });
  return { request, requests, saves: () => requests.filter((call) => call.method !== "GET") };
}

function mountUsers(table: TableDef, api: ReturnType<typeof backend>, access?: AccessDef, granted: string[] = []) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter hasMemory>
        <FtgProvider ui={testUi} apis={{ core: { request: api.request } }} dataSources={{ "country.options": countries }} access={access ? { user: access } : undefined} permissions={access ? createStaticPermissions(granted) : undefined}>
          <FtgTable table={table} urlState={false} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const box = (index: number, name: string) => within(rowOf(index)).getByRole("textbox", { name }) as HTMLInputElement;
const changedCells = () => [...document.querySelectorAll<HTMLElement>("[data-ftg-changed]")].map((element) => element.dataset.ftgEdit);
const count = () => document.querySelector("[data-ftg-batch-count]")?.textContent;
const retype = async (user: ReturnType<typeof userEvent.setup>, input: HTMLInputElement, text: string) => {
  await user.clear(input);
  await user.type(input, text);
};

describe("editing many rows at once", () => {
  it("turns every row into inputs, marks what changed, shows it for review, and saves each changed row", async () => {
    const api = backend(people());
    const user = mountUsers(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    expect(screen.queryByRole("textbox", { name: "First name" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    expect(screen.getAllByRole("textbox", { name: "First name" })).toHaveLength(3);
    expect(count()).toBe("0 changed");
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);

    await retype(user, box(0, "First name"), "Sarah");
    await retype(user, box(1, "Email"), "omid@new.example");
    await retype(user, box(2, "Last name"), "Maier");
    expect(count()).toBe("3 changed");
    expect(changedCells()).toEqual(["firstName", "email", "lastName"]);
    // Typing the old value back is not a change any more.
    await retype(user, box(2, "Last name"), "Meyer");
    expect(count()).toBe("2 changed");
    expect(changedCells()).toEqual(["firstName", "email"]);

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const review = screen.getByRole("dialog");
    expect(review.textContent).toContain("Save changes to 2 rows?");
    expect([...review.querySelectorAll("[data-ftg-batch-review] li")].map((item) => item.textContent)).toEqual(["SaraFirst name: Sara → Sarah", "OmidEmail: omid@example.com → omid@new.example"]);
    // Nothing is sent before the changes were looked at.
    expect(api.saves()).toHaveLength(0);

    await user.click(within(review).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.saves()).toHaveLength(2));
    // Each row goes as the endpoint wants it: every field, and the version it was read with.
    expect(api.saves().map((call) => [call.path, (call.body as Row).firstName, (call.body as Row).email, (call.body as Row).version])).toEqual([
      ["/users/u1", "Sarah", "sara@example.com", 3],
      ["/users/u2", "Omid", "omid@new.example", 1],
    ]);
    // Everything was saved: the table is for reading again.
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "First name" })).toBeNull());
    expect(rowOf(0).textContent).toContain("Sarah");
    expect(rowOf(1).textContent).toContain("omid@new.example");
    expect(screen.getByRole("button", { name: "Edit rows" })).toBeTruthy();
  });

  it("sends nothing while any changed row is not valid", async () => {
    const api = backend(people());
    const user = mountUsers(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    await retype(user, box(0, "First name"), "Sarah");
    await user.clear(box(1, "Email"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Fix the marked cells first. Nothing was saved.")).toBeTruthy();
    expect(within(rowOf(1).querySelector('[data-ftg-edit="email"]') as HTMLElement).getByRole("alert").textContent).toBe("Required");
    expect(api.saves()).toHaveLength(0);

    // Fixed, the review opens.
    await user.type(box(1, "Email"), "omid@fixed.example");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("dialog").textContent).toContain("Save changes to 2 rows?");
  });

  it("keeps the rows that could not be saved, with the reason, and saves the rest", async () => {
    const api = backend(people(), (id) => (id === "u2" ? { status: 409, data: null } : id === "u3" ? { status: 422, data: { errors: [{ field: "email", message: "Already in use" }] } } : undefined));
    const user = mountUsers(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    await retype(user, box(0, "First name"), "Sarah");
    await retype(user, box(1, "First name"), "Omidreza");
    await retype(user, box(2, "Email"), "sara@example.com");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getByText("1 saved, 2 could not be saved and are still marked.")).toBeTruthy());
    expect(count()).toBe("2 changed");
    // The saved row is back to a plain change-free row; the other two keep what was typed.
    expect(box(0, "First name").value).toBe("Sarah");
    expect(box(1, "First name").value).toBe("Omidreza");
    expect(rowOf(1).querySelector("[data-ftg-row-error]")?.getAttribute("aria-label")).toBe("Someone else changed this row while you were editing it.");
    expect(within(rowOf(2).querySelector('[data-ftg-edit="email"]') as HTMLElement).getByRole("alert").textContent).toBe("Already in use");
    expect(rowOf(0).querySelector("[data-ftg-row-error]")).toBeNull();

    // A row's changes can be taken back one row at a time.
    await user.click(within(rowOf(1)).getByRole("button", { name: "Undo changes to this row" }));
    expect(box(1, "First name").value).toBe("Omid");
    expect(count()).toBe("1 changed");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("textbox", { name: "Email" })).toBeNull();
    expect(rowOf(2).textContent).toContain("lena@example.com");
  });

  it("keeps changes while the user moves between pages, and saves them all", async () => {
    const api = backend(people());
    const user = mountUsers(await usersTable(["batch-edit", "pagination"], { pageSize: 2, pageSizes: [2, 20] }), api);
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    await retype(user, box(0, "First name"), "Sarah");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(box(0, "First name").value).toBe("Lena"));
    await retype(user, box(0, "First name"), "Lenny");
    expect(count()).toBe("2 changed");
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    // What was typed on the first page is still there.
    await waitFor(() => expect(box(0, "First name").value).toBe("Sarah"));
    expect(changedCells()).toEqual(["firstName"]);

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    // The review lists the change that is on another page too.
    expect([...document.querySelectorAll("[data-ftg-batch-review] li")].map((item) => item.textContent)).toEqual(["SaraFirst name: Sara → Sarah", "LenaFirst name: Lena → Lenny"]);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.saves().map((call) => call.path)).toEqual(["/users/u1", "/users/u3"]));
  });

  it("follows permissions: a locked row and a locked field stay as text", async () => {
    const access: AccessDef = { format: 1, entity: "user", fields: { salary: { edit: { key: "user.salary.edit" } } } };
    const rows = people();
    rows[1] = { ...rows[1], capabilities: { update: false } };
    const user = mountUsers(await usersTable(), backend(rows), access, []);
    await waitFor(() => expect(dataRows()).toHaveLength(3));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    // Two rows can be changed; the one that refuses stays as it is.
    expect(screen.getAllByRole("textbox", { name: "First name" })).toHaveLength(2);
    expect(rowOf(1).querySelector("[data-ftg-edit]")).toBeNull();
    expect(document.querySelector('[data-ftg-edit="salary"]')).toBeNull();
  });

  it("is one way of editing or the other, not both", async () => {
    await expect(usersTable(["row-edit", "batch-edit"])).rejects.toThrowError(/"row-edit" and "batch-edit" cannot be on together/);
  });
});
