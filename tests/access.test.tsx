// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessKeys, allows, cellAllowed, defineAccess, fieldDecision, rowActionAllowed, type AccessDef, type ModelDef, type QueryDef, type TableDef } from "../src/core";
import { createPermissionStore, createStaticPermissions, FtgForm, FtgProvider, type PermissionAdapter } from "../src/form";
import { FtgTable } from "../src/table";
import { toCsv } from "../src/table-features/export/feature";
import type { TableRuntime } from "../src/table-features/types";
import { testUi } from "../src/testing";
import { exampleForm, stubUi } from "./helpers";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

const userAccess: AccessDef = defineAccess({
  format: 1,
  entity: "user",
  view: { key: "user.view" },
  operations: { createUser: { key: "user.create" }, updateUser: { key: "user.update" }, deleteUser: { key: "user.delete" } },
  fields: {
    salary: { view: { key: "user.salary.view" }, edit: { key: "user.salary.edit" } },
    email: { edit: { key: "user.email.edit" } },
  },
  actions: { delete: { use: { key: "user.delete" }, recordAction: "delete" }, export: { use: { key: "user.export" } } },
});

const EVERYTHING = accessKeys(userAccess);
const without = (...keys: string[]) => EVERYTHING.filter((key) => !keys.includes(key));

describe("requirements", () => {
  const can = (key: string) => ["a", "b"].includes(key);

  it("asks for one key, all of several or any of several", () => {
    expect(allows(undefined, can)).toBe(true);
    expect(allows({ key: "a" }, can)).toBe(true);
    expect(allows({ key: "z" }, can)).toBe(false);
    expect(allows({ all: [{ key: "a" }, { key: "b" }] }, can)).toBe(true);
    expect(allows({ all: [{ key: "a" }, { key: "z" }] }, can)).toBe(false);
    expect(allows({ any: [{ key: "z" }, { key: "b" }] }, can)).toBe(true);
    expect(allows({ any: [{ all: [{ key: "a" }, { key: "z" }] }, { key: "y" }] }, can)).toBe(false);
    // An empty list is a mistake, and a mistake never opens a door.
    expect(allows({ all: [] }, can)).toBe(false);
    expect(allows({ any: [] }, can)).toBe(false);
  });

  it("lists every key an access file needs", () => {
    expect(EVERYTHING).toEqual(["user.view", "user.create", "user.update", "user.delete", "user.salary.view", "user.salary.edit", "user.email.edit", "user.export"]);
  });

  it("decides a field: hidden without view, read-only without edit", () => {
    const none = () => false;
    const all = () => true;
    const only = (...keys: string[]) => (key: string) => keys.includes(key);
    expect(fieldDecision(userAccess, "firstName", "edit", none)).toBe("enabled");
    expect(fieldDecision(userAccess, "salary", "edit", none)).toBe("hidden");
    expect(fieldDecision(userAccess, "salary", "edit", only("user.salary.view"))).toBe("disabled");
    expect(fieldDecision(userAccess, "salary", "edit", all)).toBe("enabled");
    // `create` falls back to `edit` unless it has its own key.
    expect(fieldDecision(userAccess, "email", "create", none)).toBe("disabled");
    const own: AccessDef = { format: 1, entity: "user", fields: { email: { edit: { key: "e" }, create: { key: "c" } } } };
    expect(fieldDecision(own, "email", "create", only("c"))).toBe("enabled");
    expect(fieldDecision(own, "email", "edit", only("c"))).toBe("disabled");
  });

  it("lets a record narrow further, and denies a record that does not answer", () => {
    const scoped: AccessDef = { format: 1, entity: "user", fields: { salary: { recordScoped: true } }, actions: { delete: { use: { key: "d" }, recordAction: "delete" } } };
    const all = () => true;
    expect(fieldDecision(scoped, "salary", "edit", all, { capabilities: { fields: { salary: { view: true, update: true } } } })).toBe("enabled");
    expect(fieldDecision(scoped, "salary", "edit", all, { capabilities: { fields: { salary: { view: true } } } })).toBe("disabled");
    expect(fieldDecision(scoped, "salary", "edit", all, {})).toBe("hidden");
    // A new record has no capabilities yet, so only the keys decide.
    expect(fieldDecision(scoped, "salary", "create", all)).toBe("enabled");
    expect(cellAllowed(scoped, "salary", { capabilities: { fields: { salary: { view: true } } } })).toBe(true);
    expect(cellAllowed(scoped, "salary", {})).toBe(false);
    expect(cellAllowed(scoped, "name", {})).toBe(true);
    expect(rowActionAllowed(scoped, "delete", { capabilities: { delete: true } })).toBe(true);
    expect(rowActionAllowed(scoped, "delete", { capabilities: {} })).toBe(false);
    expect(rowActionAllowed(scoped, "edit", {})).toBe(true);
    // Records can keep their decisions somewhere else.
    expect(cellAllowed({ ...scoped, capabilitiesPath: "_can" }, "salary", { _can: { fields: { salary: { view: true } } } })).toBe(true);
  });
});

const countries = async () => [{ value: "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11", label: "Iran" }];

async function mountForm(permissions: PermissionAdapter | undefined, props: Partial<Parameters<typeof FtgForm>[0]> = {}, operation = "createUser") {
  const form = await exampleForm(operation);
  render(
    <FtgProvider ui={stubUi} dataSources={{ "country.options": countries }} access={{ [form.model.entity]: userAccess }} permissions={permissions}>
      <FtgForm form={form} deniedFallback={<p>No access</p>} {...props} />
    </FtgProvider>,
  );
  return userEvent.setup();
}

async function fillRest(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/First name/), "Sara");
  await user.type(screen.getByLabelText(/Last name/), "Ahmadi");
  await user.click(screen.getByLabelText("Active"));
  await waitFor(() => expect(screen.getByRole("option", { name: "Iran" })).toBeTruthy());
  await user.selectOptions(screen.getByLabelText(/Country/), "Iran");
}

describe("<FtgForm> with access rules", () => {
  it("hides what the user may not see, locks what they may not change, and sends neither", async () => {
    const onSubmit = vi.fn();
    const user = await mountForm(createStaticPermissions(without("user.salary.view", "user.email.edit")), { onSubmit });
    expect(screen.queryByLabelText(/Salary/)).toBeNull();
    const email = screen.getByLabelText(/Email/) as HTMLInputElement;
    expect(email.disabled).toBe(true);
    expect((screen.getByLabelText(/First name/) as HTMLInputElement).disabled).toBe(false);

    await fillRest(user);
    await user.click(screen.getByRole("button", { name: "Create user" }));
    // Email is required by the API, but a field the user cannot fill is not held against them.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({ firstName: "Sara", lastName: "Ahmadi" });
    expect(payload).not.toHaveProperty("salary");
    expect(payload).not.toHaveProperty("email");
  });

  it("shows a field read-only to a user who may see it but not change it", async () => {
    await mountForm(createStaticPermissions(without("user.salary.edit")));
    expect((screen.getByLabelText(/Salary/) as HTMLInputElement).disabled).toBe(true);
  });

  it("changes nothing for a user who has every permission", async () => {
    const onSubmit = vi.fn();
    const user = await mountForm(createStaticPermissions("all"), { onSubmit });
    await fillRest(user);
    await user.type(screen.getByLabelText(/Email/), "sara@example.com");
    await user.type(screen.getByLabelText(/Salary/), "2500");
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ email: "sara@example.com", salary: 2500 });
  });

  it("is not drawn for a user who may not use its endpoint, or may not see the entity", async () => {
    await mountForm(createStaticPermissions(without("user.create")));
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryByLabelText(/First name/)).toBeNull();
    cleanup();
    await mountForm(createStaticPermissions(without("user.view")));
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("denies instead of guessing when the project gave no permission adapter", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await mountForm(undefined);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryByLabelText(/First name/)).toBeNull();
    expect(error.mock.calls.some((call) => String(call[0]).includes("no `permissions` adapter"))).toBe(true);
    error.mockRestore();
  });

  it("follows permissions that arrive later and change with the user", async () => {
    const permissions = createPermissionStore();
    await mountForm(permissions);
    // Not known yet: nothing protected is shown.
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(screen.queryByLabelText(/First name/)).toBeNull();

    // User A signs in: may do everything but see salaries.
    act(() => permissions.set(without("user.salary.view")));
    expect(screen.getByLabelText(/First name/)).toBeTruthy();
    expect(screen.queryByLabelText(/Salary/)).toBeNull();

    // User B takes over: sees salaries, may not change emails.
    act(() => permissions.set(without("user.email.edit")));
    expect(screen.getByLabelText(/Salary/)).toBeTruthy();
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).disabled).toBe(true);

    // The list could not be loaded: back to nothing.
    act(() => permissions.setStatus("error"));
    expect(screen.getByText("No access")).toBeTruthy();
    act(() => permissions.reset());
    expect(screen.getByRole("status").textContent).toBe("Loading…");
  });

  it("locks the whole form when the record says it cannot be changed", async () => {
    const record = { id: "u1", firstName: "Sara", lastName: "Ahmadi", email: "sara@example.com", phone: null, status: "active", birthDate: null, country: { id: "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11", name: "Iran" }, salary: 1200, version: 3, capabilities: { update: false } };
    await mountForm(createStaticPermissions("all"), { initial: record, params: { id: "u1" } }, "updateUser");
    const firstName = (await screen.findByLabelText(/First name/)) as HTMLInputElement;
    expect(firstName.value).toBe("Sara");
    expect(firstName.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

const message = (text: string) => ({ key: `test.${text}`, default: text });

const model: ModelDef = {
  format: 1,
  entity: "user",
  fields: {
    id: { type: "string", required: true },
    name: { type: "string", required: true },
    email: { type: "string", required: true, format: "email" },
    salary: { type: "integer", required: false },
  },
};

const query: QueryDef = {
  format: 1,
  id: "listUsers",
  api: "core",
  entity: "user",
  kind: "list",
  method: "GET",
  path: "/users",
  pagination: { style: "none" },
  filters: { salary: { type: "integer", required: false, field: "salary" } },
  response: { itemsPath: "" },
  rowId: "id",
  remove: { operationId: "deleteUser", path: "/users/{id}" },
};

const table: TableDef = {
  format: 1,
  id: "user.list",
  model,
  query,
  columns: [
    { name: "name", cell: "text", header: message("Name") },
    { name: "email", cell: "text", header: message("Email") },
    { name: "salary", cell: "number", header: message("Salary") },
  ],
  filters: [{ name: "salary", control: "number", label: message("Salary") }],
  rowActions: [
    { id: "edit", label: message("Edit"), kind: "navigate", to: "/users/{id}/edit" },
    { id: "delete", label: message("Delete"), kind: "delete", destructive: true, bulk: true },
  ],
  features: ["filters", "export", "row-selection", "bulk-actions"].map((name) => ({ name })),
  pageSizes: [20],
  pageSize: 20,
  density: "comfortable",
  empty: { title: message("No users yet") },
};

const rows = [
  { id: "u1", name: "Sara", email: "sara@example.com", salary: 1000, capabilities: { delete: true, fields: { salary: { view: true } } } },
  { id: "u2", name: "Omid", email: "omid@example.com", salary: 2000, capabilities: { delete: false, fields: { salary: { view: false } } } },
];

const tableAccess: AccessDef = { ...userAccess, operations: { ...userAccess.operations, listUsers: { key: "user.list" } } };
const TABLE_KEYS = accessKeys(tableAccess);
const tableWithout = (...keys: string[]) => TABLE_KEYS.filter((key) => !keys.includes(key));

function mountTable(permissions: PermissionAdapter | undefined, access: AccessDef = tableAccess) {
  const requests: string[] = [];
  const request = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    requests.push(`${method} ${path}`);
    return method === "DELETE" ? { status: 204, data: null } : { status: 200, data: rows };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FtgProvider ui={testUi} apis={{ core: { request } }} access={{ user: access }} permissions={permissions}>
        <FtgTable table={table} urlState={false} deniedFallback={<p>No access</p>} />
      </FtgProvider>
    </QueryClientProvider>,
  );
  return { requests, user: userEvent.setup() };
}

const bodyRows = () => screen.getAllByRole("row").filter((row) => row.closest("tbody"));
const headers = () => screen.getAllByRole("columnheader").map((header) => header.querySelector("[data-ftg-column]")?.getAttribute("data-ftg-column")).filter(Boolean);

describe("<FtgTable> with access rules", () => {
  it("shows everything to a user who has every permission", async () => {
    mountTable(createStaticPermissions("all"), { ...tableAccess, actions: { export: { use: { key: "user.export" } } } });
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(headers()).toEqual(["name", "email", "salary"]);
    expect(within(bodyRows()[1]!).getByText("2,000")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Export/ })).toBeTruthy();
  });

  it("removes a column, and its filter, that the user may not see", async () => {
    mountTable(createStaticPermissions(tableWithout("user.salary.view")));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(headers()).toEqual(["name", "email"]);
    expect(screen.queryByText("1,000")).toBeNull();
    // Filtering by a hidden field would give its values away.
    expect(screen.queryByLabelText("Salary")).toBeNull();
  });

  it("blanks the cell of a row that keeps the value to itself", async () => {
    const scoped: AccessDef = { ...tableAccess, fields: { salary: { recordScoped: true } } };
    mountTable(createStaticPermissions("all"), scoped);
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(within(bodyRows()[0]!).getByText("1,000")).toBeTruthy();
    expect(within(bodyRows()[1]!).queryByText("2,000")).toBeNull();
    expect(within(bodyRows()[1]!).getByText("—")).toBeTruthy();
  });

  it("leaves a blanked cell out of an export too", () => {
    const scoped: AccessDef = { format: 1, entity: "user", fields: { salary: { recordScoped: true } } };
    const runtime = { table, columns: table.columns, rows, t: (entry: unknown) => (typeof entry === "string" ? entry : (entry as { default: string }).default), canSeeCell: (row: Record<string, unknown>, column: { name: string }) => cellAllowed(scoped, column.name, row) } as unknown as TableRuntime;
    expect(toCsv(runtime).split(/\r?\n/)).toEqual(["Name,Email,Salary", "Sara,sara@example.com,1000", "Omid,omid@example.com,"]);
  });

  it("offers a row action only to users who may use it, and only on rows that allow it", async () => {
    const { user } = mountTable(createStaticPermissions("all"));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    await user.click(within(bodyRows()[0]!).getByRole("button", { name: "Row actions" }));
    expect(within(bodyRows()[0]!).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit", "Delete"]);
    // The second row says it cannot be deleted.
    await user.click(within(bodyRows()[1]!).getByRole("button", { name: "Row actions" }));
    expect(within(bodyRows()[1]!).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit"]);
    cleanup();

    // Without the key, delete is gone everywhere.
    const second = mountTable(createStaticPermissions(tableWithout("user.delete")));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    await second.user.click(within(bodyRows()[0]!).getByRole("button", { name: "Row actions" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit"]);
  });

  it("applies a bulk action only to the selected rows that allow it", async () => {
    const { user, requests } = mountTable(createStaticPermissions("all"));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    await user.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
    await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Delete" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(requests.filter((entry) => entry.startsWith("DELETE"))).toEqual(["DELETE /users/u1"]));
  });

  it("takes a table tool away from users who may not use it", async () => {
    mountTable(createStaticPermissions(tableWithout("user.export")));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("is not drawn, and asks the API nothing, for a user who may not list the entity", async () => {
    const { requests } = mountTable(createStaticPermissions(tableWithout("user.list")));
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("waits for permissions, then follows them", async () => {
    const permissions = createPermissionStore();
    const { requests } = mountTable(permissions);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(requests).toEqual([]);
    act(() => permissions.set(tableWithout("user.salary.view")));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(headers()).toEqual(["name", "email"]);
    act(() => permissions.set("all"));
    await waitFor(() => expect(headers()).toEqual(["name", "email", "salary"]));
    // A column that comes back takes its own place again, not the end of the row.
    act(() => permissions.set(tableWithout("user.salary.view")));
    await waitFor(() => expect(headers()).toEqual(["name", "email"]));
    const middle: AccessDef = { ...tableAccess, fields: { email: { view: { key: "user.email.view" } } } };
    cleanup();
    const second = createPermissionStore(["user.view", "user.list"]);
    mountTable(second, middle);
    await waitFor(() => expect(headers()).toEqual(["name", "salary"]));
    act(() => second.set("all"));
    await waitFor(() => expect(headers()).toEqual(["name", "email", "salary"]));
  });
});
