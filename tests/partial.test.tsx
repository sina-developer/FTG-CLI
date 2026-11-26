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
import { builtinTransforms, extendOperation, type AccessDef, type FormDef, type TableDef } from "../src/core";
import { createStaticPermissions, FtgForm, FtgProvider } from "../src/form";
import { buildPayload } from "../src/form/submit";
import { FtgTable } from "../src/table";
import { testUi } from "../src/testing";
import { exampleSpec, repoRoot } from "./helpers";

const salesSpec = path.join(repoRoot, "examples", "sales-api.yaml");
type Row = Record<string, unknown>;

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

const customer = (): Row => ({ id: "c1", name: "Acme", email: "info@acme.example", city: "Oslo", tier: "silver", active: true, creditLimit: 500000, version: 4 });

async function customerForm(operationId: "patchCustomer" | "updateCustomer"): Promise<FormDef> {
  const spec = await loadSpec(salesSpec, repoRoot);
  const ir = buildResource(spec, "Customer", [operationId], "core");
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  return { format: 1, id: view.id, model: ir.model, operation: ir.operations[operationId]!, layout: view.layout, sections: view.sections, rules: [], submit: view.submit };
}

function mountForm(form: FormDef, record: Row, access?: AccessDef, granted: string[] = []) {
  const request = vi.fn(async (_call: { method: string; path: string; body?: unknown }) => ({ status: 200, data: record as unknown }));
  render(
    <FtgProvider ui={testUi} apis={{ core: { request } }} access={access ? { customer: access } : undefined} permissions={access ? createStaticPermissions(granted) : undefined}>
      <FtgForm form={form} initial={record} params={{ id: "c1" }} />
    </FtgProvider>,
  );
  return { user: userEvent.setup(), request, bodies: () => request.mock.calls.map((call) => call[0].body) };
}

const retype = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) => {
  await user.clear(input);
  if (text) await user.type(input, text);
};
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save changes" }));

describe("what is sent", () => {
  it("is everything for an endpoint that takes the whole record, and only what differs for a PATCH", async () => {
    const patch = (await customerForm("patchCustomer")).operation;
    const put = (await customerForm("updateCustomer")).operation;
    // Read from the spec: a PATCH changes what it is given, and the version always goes back.
    expect(patch).toMatchObject({ method: "PATCH", kind: "patch", partial: true, alwaysSend: ["version"] });
    expect(put.partial).toBeUndefined();

    const before = { name: "Acme", email: "info@acme.example", city: "Oslo", tier: "silver", active: true, creditLimit: 5000, version: 4 };
    const after = { ...before, city: "Bergen", creditLimit: 7500 };
    // Amounts are still converted: 7,500 dollars typed, 750,000 cents sent.
    expect(buildPayload(patch, [], after, builtinTransforms, undefined, before)).toMatchObject({ payload: { city: "Bergen", creditLimit: 750000, version: 4 }, unchanged: false });
    expect(Object.keys(buildPayload(put, [], after, builtinTransforms, undefined, before).payload).sort()).toEqual(["active", "city", "creditLimit", "email", "name", "tier", "version"]);
    // Nothing differs: only what is always sent is left, and the caller is told there is nothing to save.
    expect(buildPayload(patch, [], before, builtinTransforms, undefined, before)).toMatchObject({ payload: { version: 4 }, unchanged: true });
    // A field the user emptied is sent as empty; a field that was never touched is not sent at all.
    expect(buildPayload(patch, [], { ...before, city: "" }, builtinTransforms, undefined, before).payload).toEqual({ city: null, version: 4 });
    // A field the user may not change is left out even if its value differs.
    expect(buildPayload(patch, [], after, builtinTransforms, new Set(["creditLimit"]), before).payload).toEqual({ city: "Bergen", version: 4 });
    // Without the record to compare with, nothing can be called unchanged.
    expect(Object.keys(buildPayload(patch, [], after, builtinTransforms).payload)).toHaveLength(7);
  });

  it("can be switched on for a PUT that accepts part of a record, in the api file", async () => {
    const put = (await customerForm("updateCustomer")).operation;
    const partial = extendOperation(put, { partial: true, alwaysSend: ["version"] });
    const before = { name: "Acme", email: "info@acme.example", city: "Oslo", tier: "silver", active: true, creditLimit: 5000, version: 4 };
    expect(buildPayload(partial, [], { ...before, name: "Acme Ltd" }, builtinTransforms, undefined, before).payload).toEqual({ name: "Acme Ltd", version: 4 });
    expect(extendOperation(put, { ignoresUnauthorizedFields: true }).ignoresUnauthorizedFields).toBe(true);
  });
});

describe("a form of a PATCH endpoint", () => {
  it("sends only the fields that were changed, plus the version", async () => {
    const { user, bodies } = mountForm(await customerForm("patchCustomer"), customer());
    await retype(user, screen.getByLabelText(/^City/), "Bergen");
    await user.click(screen.getByLabelText(/^Active/));
    await save(user);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    expect(bodies()[0]).toEqual({ city: "Bergen", active: false, version: 4 });
  });

  it("asks the API for nothing when nothing was changed, and says so", async () => {
    const { user, request } = mountForm(await customerForm("patchCustomer"), customer());
    await save(user);
    await waitFor(() => expect(document.querySelector("[data-ftg-form-info]")?.textContent).toBe("Nothing was changed."));
    expect(request).not.toHaveBeenCalled();
    // Typing a value and then the old one back is not a change either.
    await retype(user, screen.getByLabelText(/^Name/), "Other");
    await retype(user, screen.getByLabelText(/^Name/), "Acme");
    await save(user);
    expect(request).not.toHaveBeenCalled();
  });

  it("still validates what is sent, and treats what was just saved as the record", async () => {
    const { user, bodies } = mountForm(await customerForm("patchCustomer"), customer());
    await retype(user, screen.getByLabelText(/^Email/), "not-an-email");
    await save(user);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Enter a valid email address"));
    expect(bodies()).toHaveLength(0);

    await retype(user, screen.getByLabelText(/^Email/), "sales@acme.example");
    await save(user);
    await waitFor(() => expect(bodies()).toEqual([{ email: "sales@acme.example", version: 4 }]));
    // The email is saved now. Changing the name next sends the name, not the email again.
    await retype(user, screen.getByLabelText(/^Name/), "Acme Ltd");
    await save(user);
    await waitFor(() => expect(bodies()).toHaveLength(2));
    expect(bodies()[1]).toEqual({ name: "Acme Ltd", version: 4 });
  });

  it("leaves a field the user may not change out of the request, whatever happens to the rest", async () => {
    const access: AccessDef = { format: 1, entity: "customer", fields: { creditLimit: { edit: { key: "customer.credit.edit" } } } };
    const { user, bodies } = mountForm(await customerForm("patchCustomer"), customer(), access, []);
    expect((screen.getByLabelText(/^Credit limit/) as HTMLInputElement).disabled).toBe(true);
    await retype(user, screen.getByLabelText(/^City/), "Bergen");
    await save(user);
    await waitFor(() => expect(bodies()).toEqual([{ city: "Bergen", version: 4 }]));
  });

  it("is unlike a form of a PUT endpoint, which sends the whole record every time", async () => {
    const { user, bodies } = mountForm(await customerForm("updateCustomer"), customer());
    await save(user);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    expect(bodies()[0]).toEqual({ name: "Acme", email: "info@acme.example", city: "Oslo", tier: "silver", active: true, creditLimit: 500000, version: 4 });
  });
});

// ---------------------------------------------------------------- rows edited in a table

async function customersTable(features: string[]): Promise<TableDef> {
  const spec = await loadSpec(salesSpec, repoRoot);
  const list = buildList(spec, "listCustomers", "core");
  const view = buildTableView(list, "list-customers", features, editFor(spec, list, "core"));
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
  };
}

function mountTable(table: TableDef, rows: Row[]) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const request = vi.fn(async (call: { method: string; path: string; body?: unknown }) => {
    calls.push(call);
    if (call.method === "GET") return { status: 200, data: structuredClone({ items: rows, total: rows.length }) as unknown };
    const id = call.path.split("/").pop();
    const index = rows.findIndex((row) => row.id === id);
    rows[index] = { ...rows[index], ...(call.body as Row), version: Number((call.body as Row).version) + 1 };
    return { status: 200, data: structuredClone(rows[index]) as unknown };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NuqsTestingAdapter hasMemory>
        <FtgProvider ui={testUi} apis={{ core: { request } }}>
          <FtgTable table={table} urlState={false} />
        </FtgProvider>
      </NuqsTestingAdapter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), saves: () => calls.filter((call) => call.method !== "GET") };
}

const dataRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody") && within(row).queryAllByRole("cell").length > 1);
const rowOf = (index: number) => dataRows()[index] as HTMLElement;
const customers = (): Row[] => [customer(), { id: "c2", name: "Bolt", email: "hi@bolt.example", city: null, tier: "gold", active: false, creditLimit: 100000, version: 1 }];

describe("rows edited in a table", () => {
  it("are saved through the PATCH endpoint when the API has one, sending only the changed cells", async () => {
    const table = await customersTable(["row-edit", "pagination"]);
    // The API has both; PATCH is the one that cannot wipe what the user did not touch.
    expect(table.query.update).toEqual({ operationId: "patchCustomer", method: "PATCH", path: "/customers/{id}" });
    expect(table.edit?.operation).toMatchObject({ id: "patchCustomer", partial: true, alwaysSend: ["version"] });

    const { user, saves } = mountTable(table, customers());
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(rowOf(0)).getByRole("button", { name: "Edit row" }));
    await retype(user, within(rowOf(0)).getByRole("textbox", { name: "City" }), "Bergen");
    await user.click(within(rowOf(0)).getByRole("button", { name: "Save row" }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toEqual({ method: "PATCH", path: "/customers/c1", body: { city: "Bergen", version: 4 } });
    await waitFor(() => expect(rowOf(0).textContent).toContain("Bergen"));
  });

  it("are not sent at all when nothing in the row was changed", async () => {
    const { user, saves } = mountTable(await customersTable(["row-edit", "pagination"]), customers());
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(within(rowOf(1)).getByRole("button", { name: "Edit row" }));
    await user.click(within(rowOf(1)).getByRole("button", { name: "Save row" }));
    // Back to reading, with no request made.
    await waitFor(() => expect(within(rowOf(1)).queryByRole("textbox", { name: "Name" })).toBeNull());
    expect(saves()).toHaveLength(0);
  });

  it("send each changed row's own changes when many rows are edited at once", async () => {
    const { user, saves } = mountTable(await customersTable(["batch-edit", "pagination"]), customers());
    await waitFor(() => expect(dataRows()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Edit rows" }));
    await retype(user, within(rowOf(0)).getByRole("textbox", { name: "Name" }), "Acme Ltd");
    await retype(user, within(rowOf(1)).getByRole("textbox", { name: "City" }), "Turku");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves().map((call) => [call.method, call.path, call.body])).toEqual([
      ["PATCH", "/customers/c1", { name: "Acme Ltd", version: 4 }],
      ["PATCH", "/customers/c2", { city: "Turku", version: 1 }],
    ]);
  });

  it("still send the whole row where the API only has PUT", async () => {
    const spec = await loadSpec(exampleSpec, repoRoot);
    const list = buildList(spec, "listUsers", "core");
    expect(list.query.update).toMatchObject({ operationId: "updateUser", method: "PUT" });
    expect(editFor(spec, list, "core")?.operation.partial).toBeUndefined();
  });
});
