// @vitest-environment jsdom
// Permissions, further: a rule for a section of a form and for a named part of a table, and
// letting go of everything loaded and typed when the user changes.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessKeys, declaresAccess, sectionAllowed, slotAllowed, type AccessDef, type FormDef, type ModelDef, type OperationDef, type QueryDef, type TableDef } from "../src/core";
import { createPermissionStore, createStaticPermissions, FtgForm, FtgProvider } from "../src/form";
import { FtgTable } from "../src/table";
import { submitForm, testUi } from "../src/testing";

const message = (text: string) => ({ key: `test.${text}`, default: text });
type Row = Record<string, unknown>;
type Request = { method: string; path: string; body?: unknown };

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

describe("rules for parts of a form and of a table", () => {
  const access: AccessDef = { format: 1, entity: "user", view: { key: "user.view" }, sections: { pay: { key: "user.pay" }, "updateUser:notes": { key: "user.notes" } }, slots: { history: { key: "user.history" } }, public: ["listUsers"] };
  const can = (keys: string[]) => (key: string) => keys.includes(key);

  it("are met by a key, like any other requirement", () => {
    expect(sectionAllowed(access, "createUser", "pay", can([]))).toBe(false);
    expect(sectionAllowed(access, "createUser", "pay", can(["user.pay"]))).toBe(true);
    // A rule written for one form does not touch the others.
    expect(sectionAllowed(access, "createUser", "notes", can([]))).toBe(true);
    expect(sectionAllowed(access, "updateUser", "notes", can([]))).toBe(false);
    expect(sectionAllowed(access, "createUser", "main", can([]))).toBe(true);
    expect(sectionAllowed(undefined, "createUser", "pay", can([]))).toBe(true);
    expect(slotAllowed(access, "history", can([]))).toBe(false);
    expect(slotAllowed(access, "history", can(["user.history"]))).toBe(true);
    expect(slotAllowed(access, "other", can([]))).toBe(true);
    expect(accessKeys(access)).toEqual(["user.view", "user.pay", "user.notes", "user.history"]);
  });

  it("say whether a form, a table or an action has been spoken for (strict mode asks)", () => {
    // What the whole entity needs covers its forms and tables; an action has to be named.
    expect(declaresAccess(access, "operation", "createUser")).toBe(true);
    expect(declaresAccess(access, "action", "export")).toBe(false);
    expect(declaresAccess({ format: 1, entity: "user", public: ["export"] }, "action", "export")).toBe(true);
    expect(declaresAccess({ format: 1, entity: "user", public: true }, "action", "anything")).toBe(true);
    expect(declaresAccess({ format: 1, entity: "user", operations: { createUser: { key: "k" } } }, "operation", "updateUser")).toBe(false);
    expect(declaresAccess({ format: 1, entity: "user", actions: { delete: { use: { key: "k" } } } }, "action", "delete")).toBe(true);
    expect(declaresAccess(undefined, "operation", "createUser")).toBe(false);
  });

  const operation: OperationDef = {
    format: 1,
    id: "createUser",
    api: "core",
    entity: "user",
    kind: "create",
    method: "POST",
    path: "/users",
    write: { fields: { name: { type: "string", required: true }, salary: { type: "integer", required: true }, iban: { type: "string", required: false } } },
    toForm: [],
    toWrite: [{ kind: "emptyToNull", field: "name", required: true }, { kind: "emptyToNull", field: "salary", required: true }, { kind: "emptyToNull", field: "iban" }],
  };
  const form: FormDef = {
    format: 1,
    id: "user.create",
    model: { format: 1, entity: "user", fields: {} },
    operation,
    layout: { type: "grid", columns: 1 },
    sections: [
      { id: "main", title: message("Person"), fields: [{ name: "name", widget: "text", label: message("Name") }] },
      { id: "pay", title: message("Pay"), fields: [{ name: "salary", widget: "number", label: message("Salary") }, { name: "iban", widget: "text", label: message("IBAN") }] },
    ],
    rules: [],
    submit: { label: message("Save") },
  };

  it("a section the user may not see is not drawn, and its fields are neither asked for nor sent", async () => {
    const onSubmit = vi.fn();
    const rules = { user: { format: 1, entity: "user", sections: { pay: { key: "user.pay" } } } satisfies AccessDef };
    render(
      <FtgProvider ui={testUi} access={rules} permissions={createStaticPermissions([])}>
        <FtgForm form={form} onSubmit={onSubmit} />
      </FtgProvider>,
    );
    const user = userEvent.setup();
    expect(screen.getByText("Person")).toBeTruthy();
    expect(screen.queryByText("Pay")).toBeNull();
    expect(document.querySelector('[data-ftg-field="salary"]')).toBeNull();
    await user.type(screen.getByLabelText(/Name/), "Sara");
    await submitForm(user);
    // The salary is required by the API, but this user was never asked for it.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ name: "Sara" }));
    cleanup();

    render(
      <FtgProvider ui={testUi} access={rules} permissions={createStaticPermissions(["user.pay"])}>
        <FtgForm form={form} onSubmit={onSubmit} />
      </FtgProvider>,
    );
    expect(screen.getByText("Pay")).toBeTruthy();
    expect(screen.getByLabelText(/Salary/)).toBeTruthy();
  });

  it("a wizard or tabs skip the section as well", async () => {
    const tabs: FormDef = { ...form, layout: { type: "tabs", columns: 1 } };
    render(
      <FtgProvider ui={testUi} access={{ user: { format: 1, entity: "user", sections: { pay: { key: "user.pay" } } } }} permissions={createStaticPermissions([])}>
        <FtgForm form={tabs} onSubmit={() => undefined} />
      </FtgProvider>,
    );
    // One section left: nothing to switch between.
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByLabelText(/Name/)).toBeTruthy();
  });
});

const model: ModelDef = { format: 1, entity: "user", fields: { id: { type: "string", required: true }, name: { type: "string", required: true } } };
const query: QueryDef = { format: 1, id: "listUsers", api: "core", entity: "user", kind: "list", method: "GET", path: "/users", pagination: { style: "none" }, filters: {}, response: { itemsPath: "" }, rowId: "id" };
const table = (features: TableDef["features"]): TableDef => ({ format: 1, id: "user.list", model, query, columns: [{ name: "name", cell: "text", header: message("Name") }], filters: [], rowActions: [], features, pageSizes: [20], pageSize: 20, density: "comfortable", empty: { title: message("No users") } });
const dataRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody") && within(row).queryAllByRole("cell").length > 0);

describe("a named part of a table", () => {
  it("is given only to a user who may have it", async () => {
    const Detail = ({ row }: { row: Row }) => <p>History of {String(row.name)}</p>;
    const draw = (keys: string[]) =>
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <NuqsTestingAdapter hasMemory>
            <FtgProvider ui={testUi} apis={{ core: { request: async () => ({ status: 200, data: [{ id: "1", name: "Sara" }] }) } }} rowDetails={{ history: Detail }} access={{ user: { format: 1, entity: "user", slots: { history: { key: "user.history" } } } }} permissions={createStaticPermissions(keys)}>
              <FtgTable table={table([{ name: "row-expand", options: { slot: "history" } }])} />
            </FtgProvider>
          </NuqsTestingAdapter>
        </QueryClientProvider>,
      );
    draw([]);
    await waitFor(() => expect(screen.getByText("Sara")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Show details" })).toBeNull();
    cleanup();
    draw(["user.history"]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    expect(await screen.findByText("History of Sara")).toBeTruthy();
  });
});

describe("another user", () => {
  it("is told by the store that holds the keys", () => {
    const store = createPermissionStore();
    const seen: string[] = [];
    function Probe() {
      seen.push(`${store.useStatus()}:${store.useScope?.() ?? ""}`);
      return null;
    }
    render(<Probe />);
    act(() => store.set(["a"], "sara"));
    act(() => store.setScope("omid"));
    // The same again changes nothing, and draws nothing.
    act(() => store.setScope("omid"));
    act(() => store.set(["a"]));
    expect([...new Set(seen)]).toEqual(["loading:", "ready:sara", "ready:omid"]);
    expect(createStaticPermissions([], "ready", "tenant-7").useScope?.()).toBe("tenant-7");
  });

  it("never sees rows that were fetched for the one before: the table asks again and the old answers are thrown away", async () => {
    const store = createPermissionStore("all");
    store.setScope("sara");
    const calls: string[] = [];
    let who = "sara";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <NuqsTestingAdapter hasMemory>
          <FtgProvider ui={testUi} apis={{ core: { request: async (call: Request) => (calls.push(`${who} ${call.method} ${call.path}`), { status: 200, data: [{ id: "1", name: `Row of ${who}` }] }) } }} access={{ user: { format: 1, entity: "user", view: { key: "user.view" } } }} permissions={store}>
            <FtgTable table={table([{ name: "row-selection" }])} />
          </FtgProvider>
        </NuqsTestingAdapter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText("Row of sara")).toBeTruthy());
    const scopes = () => [...new Set(client.getQueryCache().findAll().map((entry) => String(entry.queryKey[1])))];
    expect(scopes()).toEqual(["sara"]);
    const user = userEvent.setup();
    await user.click(within(dataRows()[0] as HTMLElement).getByRole("checkbox"));

    who = "omid";
    act(() => store.set("all", "omid"));
    await waitFor(() => expect(screen.getByText("Row of omid")).toBeTruthy());
    expect(screen.queryByText("Row of sara")).toBeNull();
    expect(calls).toEqual(["sara GET /users", "omid GET /users"]);
    // Nothing of the first user is kept, and nothing she selected is still selected.
    await waitFor(() => expect(scopes()).toEqual(["omid"]));
    expect((within(dataRows()[0] as HTMLElement).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("gets a form that starts over: the record is read again, and what was typed is gone", async () => {
    const store = createPermissionStore("all");
    store.setScope("sara");
    let who = "sara";
    const request = vi.fn(async (_call: Request) => ({ status: 200, data: { id: "7", name: `Record for ${who}`, version: 1 } }));
    const operation: OperationDef = { format: 1, id: "updateUser", api: "core", entity: "user", kind: "update", method: "PUT", path: "/users/{id}", write: { fields: { name: { type: "string", required: true } } }, readOperation: { operationId: "getUser", path: "/users/{id}" }, toForm: [{ kind: "copy", field: "name" }], toWrite: [] };
    const form: FormDef = { format: 1, id: "user.update", model, operation, layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: [{ name: "name", widget: "text", label: message("Name") }] }], rules: [], submit: { label: message("Save") } };
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }} permissions={store}>
        <FtgForm form={form} params={{ id: "7" }} />
      </FtgProvider>,
    );
    const name = () => screen.getByLabelText(/Name/) as HTMLInputElement;
    await waitFor(() => expect(name().value).toBe("Record for sara"));
    const user = userEvent.setup();
    await user.type(name(), " (edited)");
    expect(name().value).toBe("Record for sara (edited)");

    who = "omid";
    act(() => store.setScope("omid"));
    await waitFor(() => expect(name().value).toBe("Record for omid"));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("changes nothing for an app that never says who is looking", async () => {
    const calls: string[] = [];
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NuqsTestingAdapter hasMemory>
          <FtgProvider ui={testUi} apis={{ core: { request: async (call: Request) => (calls.push(call.path), { status: 200, data: [{ id: "1", name: "Sara" }] }) } }}>
            <FtgTable table={table([])} />
          </FtgProvider>
        </NuqsTestingAdapter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText("Sara")).toBeTruthy());
    expect(calls).toEqual(["/users"]);
  });
});
