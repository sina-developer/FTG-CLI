// @vitest-environment jsdom
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { buildTableView, editFor } from "../src/cli/gen/table";
import { buildResource } from "../src/cli/openapi/ir";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import { applyToForm, applyToWrite, type AccessDef, type FormDef, type TableDef } from "../src/core";
import { createStaticPermissions, FtgForm, FtgProvider } from "../src/form";
import { FtgTable } from "../src/table";
import { replaceRow } from "../src/table/rows";
import { testUi } from "../src/testing";
import { columnTotal, computeValue, withComputed } from "../src/widgets/line-items/lines";
import { exampleSpec, repoRoot } from "./helpers";

const salesSpec = path.join(repoRoot, "examples", "sales-api.yaml");
type Row = Record<string, unknown>;

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

// ---------------------------------------------------------------- lines in a form

async function invoiceForm(operationId: "createInvoice" | "updateInvoice"): Promise<FormDef> {
  const spec = await loadSpec(salesSpec, repoRoot);
  const ir = buildResource(spec, "Invoice", [operationId], "core");
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  return { format: 1, id: view.id, model: ir.model, operation: ir.operations[operationId]!, layout: view.layout, sections: view.sections, rules: [], submit: view.submit };
}

function mountForm(form: FormDef, props: Partial<Parameters<typeof FtgForm>[0]> = {}) {
  render(
    <FtgProvider ui={testUi}>
      <FtgForm form={form} {...props} />
    </FtgProvider>,
  );
  return userEvent.setup();
}

const cell = (line: number, name: string) => document.querySelector(`[data-ftg-line="${line}"] [data-ftg-cell="${name}"]`) as HTMLElement;
const lineCount = () => document.querySelectorAll("[data-ftg-line]").length;
const grandTotal = (name: string) => document.querySelector(`[data-ftg-lines-total] [data-ftg-total="${name}"]`)?.textContent;

async function fillHeader(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Number/), "INV-1");
  await user.type(screen.getByLabelText(/^Customer/), "Acme");
  await user.click(screen.getByRole("radio", { name: "Draft" }));
}

async function fillLine(user: ReturnType<typeof userEvent.setup>, line: number, description: string, quantity: string, price: string) {
  if (description) await user.type(screen.getByLabelText(`Description, line ${line}`), description);
  if (quantity) await user.type(screen.getByLabelText(`Quantity, line ${line}`), quantity);
  if (price) await user.type(screen.getByLabelText(new RegExp(`^Unit price, line ${line}`)), price);
}

describe("the arithmetic of a line", () => {
  const total = { name: "lineTotal", widget: "number", label: { key: "t", default: "Total" }, compute: { kind: "product" as const, of: ["quantity", "unitPrice"] }, aggregate: "sum" as const };

  it("multiplies or adds the columns it names, and waits for missing numbers", () => {
    expect(computeValue(total, { quantity: 3, unitPrice: 2.5 })).toBe(7.5);
    // No binary noise: 0.1 × 3 is 0.3.
    expect(computeValue(total, { quantity: 3, unitPrice: 0.1 })).toBe(0.3);
    expect(computeValue(total, { quantity: 3, unitPrice: null })).toBeUndefined();
    expect(computeValue({ ...total, compute: { kind: "sum", of: ["net", "tax"] } }, { net: 10, tax: 2 })).toBe(12);
    expect(columnTotal(total, [{ quantity: 3, unitPrice: 2.5 }, { quantity: 1, unitPrice: null }, { quantity: 2, unitPrice: 10 }])).toBe(27.5);
  });

  it("writes a computed column into the line only when the API has a field for it", () => {
    const columns = [total];
    expect(withComputed(columns, {}, { quantity: 2, unitPrice: 5 })).toEqual({ quantity: 2, unitPrice: 5 });
    expect(withComputed(columns, { lineTotal: { type: "number", required: true } }, { quantity: 2, unitPrice: 5 })).toEqual({ quantity: 2, unitPrice: 5, lineTotal: 10 });
  });
});

describe("a form with lines", () => {
  it("is generated as a grid: a column per field of a line, a line total and a grand total", async () => {
    const form = await invoiceForm("updateInvoice");
    const lines = form.sections.flatMap((section) => section.fields).find((view) => view.name === "lines")!;
    expect(lines).toMatchObject({ widget: "line-items", span: 2 });
    expect(lines.columns?.map((column) => `${column.name}:${column.widget}`)).toEqual(["description:text", "quantity:number", "unitPrice:money", "taxable:switch", "lineTotal:number"]);
    // Quantity and unit price are recognized; their product is shown and summed, not sent.
    expect(lines.columns?.at(-1)).toMatchObject({ compute: { kind: "product", of: ["quantity", "unitPrice"] }, aggregate: "sum" });

    // Each line goes through the same steps a field of the form does.
    const record = { number: "INV-7", customer: "Acme", status: "sent", lines: [{ id: "l1", description: "Paper", quantity: 2, unitPrice: 1250, taxable: true }], version: 4 };
    const values = applyToForm(form.operation.toForm, record);
    expect(values.lines).toEqual([{ description: "Paper", quantity: 2, unitPrice: 12.5, taxable: true }]);
    expect(applyToWrite(form.operation.toWrite, values).lines).toEqual([{ description: "Paper", quantity: 2, unitPrice: 1250, taxable: true }]);
  });

  it("adds lines, works out their totals as they are typed, and sends them in the API's units", async () => {
    const onSubmit = vi.fn();
    const user = mountForm(await invoiceForm("createInvoice"), { onSubmit });
    expect(screen.getByText("No lines yet")).toBeTruthy();
    await fillHeader(user);

    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(lineCount()).toBe(1);
    expect(cell(0, "lineTotal").textContent).toBe("—");
    await fillLine(user, 1, "Widget", "3", "2.50");
    expect(cell(0, "lineTotal").textContent).toBe("$7.50");

    await user.click(screen.getByRole("button", { name: "Add line" }));
    await fillLine(user, 2, "Service", "2", "10");
    await user.click(screen.getByRole("switch", { name: "Taxable, line 2" }));
    expect(cell(1, "lineTotal").textContent).toBe("$20.00");
    expect(grandTotal("lineTotal")).toBe("$27.50");

    await user.click(screen.getByRole("button", { name: "Create invoice" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // Amounts are typed in dollars and sent in cents; the line total is not a field of the API.
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      number: "INV-1",
      customer: "Acme",
      status: "draft",
      issuedOn: null,
      lines: [
        { description: "Widget", quantity: 3, unitPrice: 250, taxable: false },
        { description: "Service", quantity: 2, unitPrice: 1000, taxable: true },
      ],
    });
  });

  it("puts each error on the cell it belongs to, and the list's own error under the grid", async () => {
    const onSubmit = vi.fn();
    const user = mountForm(await invoiceForm("createInvoice"), { onSubmit });
    await fillHeader(user);

    // No line at all: the API wants at least one.
    await user.click(screen.getByRole("button", { name: "Create invoice" }));
    const field = () => document.querySelector('[data-ftg-field="lines"]') as HTMLElement;
    await waitFor(() => expect(within(field()).getByRole("alert").textContent).toMatch(/at least 1/i));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Add line" }));
    await user.click(screen.getByRole("button", { name: "Add line" }));
    await fillLine(user, 1, "Widget", "1", "5");
    // The second line has a quantity of 0 and nothing else.
    await fillLine(user, 2, "", "0", "");
    await user.click(screen.getByRole("button", { name: "Create invoice" }));
    await waitFor(() => expect(within(cell(1, "description")).getByRole("alert").textContent).toBe("Required"));
    expect(within(cell(1, "quantity")).getByRole("alert").textContent).toBe("Must be 1 or more");
    expect(within(cell(1, "unitPrice")).getByRole("alert").textContent).toBe("Required");
    expect(within(cell(0, "description")).queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Description, line 2").getAttribute("aria-invalid")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("removes a line, keeping what was typed in the others", async () => {
    const user = mountForm(await invoiceForm("createInvoice"));
    for (let index = 0; index < 3; index += 1) await user.click(screen.getByRole("button", { name: "Add line" }));
    await fillLine(user, 1, "First", "1", "1");
    await fillLine(user, 2, "Second", "2", "2");
    await fillLine(user, 3, "Third", "3", "3");
    await user.click(screen.getByRole("button", { name: "Remove line 2" }));
    expect(lineCount()).toBe(2);
    expect((screen.getByLabelText("Description, line 2") as HTMLInputElement).value).toBe("Third");
    expect((screen.getByLabelText("Quantity, line 2") as HTMLInputElement).value).toBe("3");
    expect(grandTotal("lineTotal")).toBe("$10.00");
  });

  it("prefills an edit form with the record's lines and puts a server error on its cell", async () => {
    const record = {
      id: "i1",
      number: "INV-7",
      customer: "Acme",
      status: "sent",
      issuedOn: null,
      lines: [
        { id: "l1", description: "Paper", quantity: 2, unitPrice: 1250, taxable: true },
        { id: "l2", description: "Ink", quantity: 1, unitPrice: 900, taxable: false },
      ],
      total: 3400,
      version: 4,
    };
    const request = vi.fn(async (_call: { method: string; path: string; body?: unknown }) => ({ status: 422, data: { message: "Validation failed", errors: [{ field: "lines.1.quantity", message: "Not in stock" }] } }));
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }}>
        <FtgForm form={await invoiceForm("updateInvoice")} initial={record} params={{ id: "i1" }} />
      </FtgProvider>,
    );
    const user = userEvent.setup();
    // 1250 cents is shown as 12.5 dollars.
    expect((screen.getByLabelText(/^Unit price, line 1/) as HTMLInputElement).value).toBe("12.5");
    expect(cell(0, "lineTotal").textContent).toBe("$25.00");
    expect(grandTotal("lineTotal")).toBe("$34.00");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0]?.[0]).toMatchObject({ method: "PUT", path: "/invoices/i1", body: { version: 4, lines: [{ description: "Paper", quantity: 2, unitPrice: 1250, taxable: true }, { description: "Ink", quantity: 1, unitPrice: 900, taxable: false }] } });
    await waitFor(() => expect(within(cell(1, "quantity")).getByRole("alert").textContent).toBe("Not in stock"));
    expect(within(cell(0, "quantity")).queryByRole("alert")).toBeNull();
  });

  it("locks the grid with the field: no typing, adding or removing", async () => {
    const access: AccessDef = { format: 1, entity: "invoice", fields: { lines: { edit: { key: "invoice.lines.edit" } } } };
    const record = { number: "INV-7", customer: "Acme", status: "sent", lines: [{ id: "l1", description: "Paper", quantity: 2, unitPrice: 1250 }], version: 4 };
    render(
      <FtgProvider ui={testUi} access={{ invoice: access }} permissions={createStaticPermissions([])}>
        <FtgForm form={await invoiceForm("updateInvoice")} initial={record} />
      </FtgProvider>,
    );
    expect((screen.getByLabelText("Description, line 1") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add line" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Remove line 1" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// ---------------------------------------------------------------- editing a row in place

const IRAN = "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11";
const GERMANY = "5c9d2d1a-3b7e-4e55-8f43-0a1c2b3d4e5f";
const countries = async () => [
  { value: IRAN, label: "Iran" },
  { value: GERMANY, label: "Germany" },
];

const people = (): Row[] => [
  { id: "u1", firstName: "Sara", lastName: "Ahmadi", email: "sara@example.com", phone: null, status: "active", birthDate: "1990-03-05", country: { id: IRAN, name: "Iran" }, salary: 250000, createdAt: "2026-01-01T00:00:00Z", version: 3 },
  { id: "u2", firstName: "Omid", lastName: "Karimi", email: "omid@example.com", phone: "+989121234567", status: "suspended", birthDate: null, country: { id: GERMANY, name: "Germany" }, salary: 180000, createdAt: "2026-01-02T00:00:00Z", version: 1 },
];

async function usersTable(features: string[] = ["row-edit", "pagination"]): Promise<TableDef> {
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
    rowActions: view.rowActions,
    features: view.features,
    pageSizes: view.pageSizes,
    pageSize: view.pageSize,
    density: "comfortable",
    empty: view.empty,
    ...(view.edit ? { edit: { operation: view.edit.operation, fields: view.edit.fields } } : {}),
  };
}

type Reply = { status: number; data: unknown };
function backend(rows: Row[], save?: (body: Row, id: string) => Reply) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const request = vi.fn(async (call: { method: string; path: string; body?: unknown }): Promise<Reply> => {
    requests.push(call);
    // A real API answers with fresh JSON every time, never with objects the table already holds.
    if (call.method === "GET") return { status: 200, data: structuredClone({ items: rows, total: rows.length }) };
    const id = call.path.split("/").pop() as string;
    if (save) return save(call.body as Row, id);
    // The backend's own answer: the row as it is now stored.
    const index = rows.findIndex((row) => row.id === id);
    const body = call.body as Row;
    rows[index] = { ...rows[index], ...body, country: { id: body.countryId, name: body.countryId === IRAN ? "Iran" : "Germany" }, version: Number(body.version) + 1 };
    return { status: 200, data: structuredClone(rows[index]) };
  });
  return { request, requests, saves: () => requests.filter((call) => call.method !== "GET") };
}

function mountTable(table: TableDef, api: ReturnType<typeof backend>, options: { access?: AccessDef; granted?: string[]; actions?: Record<string, (rows: Row[]) => void | Promise<void>> } = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter hasMemory>
        <FtgProvider
          ui={testUi}
          apis={{ core: { request: api.request } }}
          dataSources={{ "country.options": countries }}
          actions={options.actions}
          access={options.access ? { user: options.access } : undefined}
          permissions={options.access ? createStaticPermissions(options.granted ?? []) : undefined}
        >
          <FtgTable table={table} urlState={false} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const dataRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody") && within(row).queryAllByRole("cell").length > 1);
const rowOf = (index: number) => dataRows()[index] as HTMLElement;
const editor = (index: number, name: string) => rowOf(index).querySelector(`[data-ftg-edit="${name}"]`) as HTMLElement | null;

describe("editing a row in place", () => {
  it("is described from the endpoint that saves one row", async () => {
    const table = await usersTable();
    expect(table.query.update).toEqual({ operationId: "updateUser", method: "PUT", path: "/users/{id}" });
    expect(table.edit?.operation).toMatchObject({ id: "updateUser", method: "PUT", path: "/users/{id}" });
    // Every field of the request has an input; a choice is a dropdown in a cell, and the version stays hidden.
    expect(table.edit?.fields.map((view) => `${view.name}:${view.widget}`)).toEqual(["firstName:text", "lastName:text", "email:email", "phone:phone", "status:select", "birthDate:date", "countryId:select", "salary:number", "version:hidden"]);
  });

  it("turns the cells of one row into inputs and saves the whole row with Enter", async () => {
    const api = backend(people());
    const user = mountTable(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    expect(editor(0, "firstName")).toBeNull();

    await user.click(within(rowOf(0)).getByRole("button", { name: "Edit row" }));
    const first = within(rowOf(0)).getByRole("textbox", { name: "First name" }) as HTMLInputElement;
    expect(first.value).toBe("Sara");
    // Typing starts in the first cell, and the other row waits its turn.
    expect(document.activeElement).toBe(first);
    expect((within(rowOf(1)).getByRole("button", { name: "Edit row" }) as HTMLButtonElement).disabled).toBe(true);
    expect(editor(1, "firstName")).toBeNull();

    await user.clear(first);
    await user.type(first, "Sarah");
    // The country column shows a name; what is edited is the ID behind it.
    await waitFor(() => expect(within(rowOf(0)).getByRole("option", { name: "Germany" })).toBeTruthy());
    await user.selectOptions(within(rowOf(0)).getByRole("combobox", { name: "Country" }), "Germany");
    await user.type(first, "{Enter}");

    await waitFor(() => expect(api.saves()).toHaveLength(1));
    expect(api.saves()[0]).toEqual({
      method: "PUT",
      path: "/users/u1",
      // The row as the endpoint wants it: every field, the reference as an ID, and the version it was read with.
      body: { firstName: "Sarah", lastName: "Ahmadi", email: "sara@example.com", phone: null, status: "active", birthDate: "1990-03-05", countryId: GERMANY, salary: 250000, version: 3 },
    });
    await waitFor(() => expect(editor(0, "firstName")).toBeNull());
    expect(rowOf(0).textContent).toContain("Sarah");
    expect(rowOf(0).textContent).toContain("Germany");
    expect((within(rowOf(1)).getByRole("button", { name: "Edit row" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("checks the row against the model before sending, and Escape puts everything back", async () => {
    const api = backend(people());
    const user = mountTable(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(rowOf(1)).getByRole("button", { name: "Edit row" }));
    const email = within(rowOf(1)).getByRole("textbox", { name: "Email" });
    await user.clear(email);
    await user.click(within(rowOf(1)).getByRole("button", { name: "Save row" }));
    expect(within(editor(1, "email")!).getByRole("alert").textContent).toBe("Required");
    expect(api.saves()).toHaveLength(0);
    // The cell with the problem gets the cursor.
    await waitFor(() => expect(document.activeElement).toBe(email));

    await user.type(email, "not-an-email");
    await user.click(within(rowOf(1)).getByRole("button", { name: "Save row" }));
    expect(within(editor(1, "email")!).getByRole("alert").textContent).toBe("Enter a valid email address");

    await user.type(email, "{Escape}");
    expect(editor(1, "email")).toBeNull();
    expect(rowOf(1).textContent).toContain("omid@example.com");
    expect(api.saves()).toHaveLength(0);
  });

  it("shows what the server refuses on the cell, and keeps what was typed when the save fails", async () => {
    let reply: Reply = { status: 422, data: { message: "Validation failed", errors: [{ field: "email", message: "Already in use" }] } };
    const api = backend(people(), () => reply);
    const user = mountTable(await usersTable(), api);
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(rowOf(0)).getByRole("button", { name: "Edit row" }));
    const email = within(rowOf(0)).getByRole("textbox", { name: "Email" }) as HTMLInputElement;
    await user.clear(email);
    await user.type(email, "omid@example.com");
    await user.click(within(rowOf(0)).getByRole("button", { name: "Save row" }));
    await waitFor(() => expect(within(editor(0, "email")!).getByRole("alert").textContent).toBe("Already in use"));

    // Someone else saved the record in the meantime.
    reply = { status: 409, data: null };
    await user.click(within(rowOf(0)).getByRole("button", { name: "Save row" }));
    await waitFor(() => expect(screen.getByText(/Someone else changed this record/)).toBeTruthy());
    expect(email.value).toBe("omid@example.com");
    await user.click(within(rowOf(0)).getByRole("button", { name: "Cancel editing" }));
    expect(editor(0, "email")).toBeNull();
  });

  it("follows permissions: a field, a single row, or the endpoint itself", async () => {
    const access: AccessDef = { format: 1, entity: "user", operations: { updateUser: { key: "user.update" } }, fields: { salary: { edit: { key: "user.salary.edit" } } } };
    const rows = people();
    rows[1] = { ...rows[1], capabilities: { update: false } };
    const api = backend(rows);
    const table = await usersTable();
    const user = mountTable(table, api, { access, granted: ["user.update"] });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    // The second row says it cannot be changed.
    expect(within(rowOf(1)).queryByRole("button", { name: "Edit row" })).toBeNull();

    await user.click(within(rowOf(0)).getByRole("button", { name: "Edit row" }));
    // Salary may be seen but not changed: it stays as text and is left out of the request.
    expect(editor(0, "salary")).toBeNull();
    expect(editor(0, "firstName")).not.toBeNull();
    await user.click(within(rowOf(0)).getByRole("button", { name: "Save row" }));
    await waitFor(() => expect(api.saves()).toHaveLength(1));
    expect(api.saves()[0]?.body).not.toHaveProperty("salary");
    cleanup();

    // Without the endpoint's permission nothing can be edited at all.
    mountTable(table, backend(people()), { access, granted: [] });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Edit row" })).toBeNull();
  });

  it("puts a saved row back into a page, a whole list, a tree and a scrolled list", () => {
    const saved = { id: "b", name: "New" };
    expect(replaceRow({ itemsPath: "items" }, "id", { items: [{ id: "a", name: "A" }, { id: "b", name: "B", capabilities: { update: true } }], total: 2 }, saved)).toEqual({
      items: [{ id: "a", name: "A" }, { id: "b", name: "New", capabilities: { update: true } }],
      total: 2,
    });
    expect(replaceRow({ itemsPath: "" }, "id", [{ id: "b", name: "B" }], saved)).toEqual([{ id: "b", name: "New" }]);
    expect(replaceRow({ itemsPath: "" }, "id", [{ id: "a", children: [{ id: "b", name: "B", children: [] }] }], saved, "children")).toEqual([{ id: "a", children: [{ id: "b", name: "New", children: [] }] }]);
    expect(replaceRow({ itemsPath: "items" }, "id", { pages: [{ items: [{ id: "a" }] }, { items: [{ id: "b", name: "B" }] }], pageParams: [1, 2] }, saved)).toEqual({
      pages: [{ items: [{ id: "a" }] }, { items: [{ id: "b", name: "New" }] }],
      pageParams: [1, 2],
    });
  });
});

// ---------------------------------------------------------------- custom row actions

describe("a row action of the project", () => {
  const withAction = async (action: Partial<TableDef["rowActions"][number]>) => {
    const table = await usersTable(["pagination"]);
    table.rowActions = [{ id: "archive", label: { key: "user.action.archive", default: "Archive" }, kind: "custom", ...action }];
    return table;
  };
  const choose = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(rowOf(0)).getByRole("button", { name: "Row actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));
  };

  it("gets the row, and the list is loaded again when it is done", async () => {
    const api = backend(people());
    const archive = vi.fn(async () => undefined);
    const user = mountTable(await withAction({}), api, { actions: { archive } });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    expect(api.requests).toHaveLength(1);
    await choose(user);
    expect(archive).toHaveBeenCalledWith([expect.objectContaining({ id: "u1" })]);
    // The action may have changed the row, so the table asks for the list again.
    await waitFor(() => expect(api.requests).toHaveLength(2));
  });

  it("asks first when the action says so", async () => {
    const api = backend(people());
    const archive = vi.fn();
    const user = mountTable(await withAction({ destructive: true, confirm: { title: { key: "c.t", default: "Archive this user?" }, description: { key: "c.d", default: "They will no longer be able to sign in." } } }), api, { actions: { archive } });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await choose(user);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Archive this user?");
    expect(dialog.textContent).toContain("They will no longer be able to sign in.");
    expect(archive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(archive).not.toHaveBeenCalled();

    await choose(user);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive).toHaveBeenCalledTimes(1);
  });

  it("says so when the action fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const api = backend(people());
    const user = mountTable(await withAction({}), api, {
      actions: {
        archive: async () => {
          throw new Error("offline");
        },
      },
    });
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await choose(user);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Archive could not be completed. Try again."));
    vi.restoreAllMocks();
  });
});
