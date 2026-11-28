// @vitest-environment jsdom
// The inputs that are more than one box, on the CRM example: a search box for a long list, a
// picker in a dialog, files, a range of dates and an object drawn field by field.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { planOptions } from "../src/cli/gen/options";
import { buildResource } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { applyToWrite, fieldToZod, type FieldDef, type FieldView, type FormDef, type FtgUiContract, type OperationDef } from "../src/core";
import { FtgForm, FtgProvider, optionsLoader } from "../src/form";
import { sameValue, toFormData } from "../src/form/submit";
import { fillForm, submitForm, testUi } from "../src/testing";
import { formatSize } from "../src/widgets/file/upload";
import { repoRoot } from "./helpers";

afterEach(cleanup);

const crmSpec = path.join(repoRoot, "examples", "crm-api.yaml");
type Operation = "createCustomer" | "updateCustomer" | "uploadCustomerDocument";

async function crmForm(operationId: Operation, edit: (views: FieldView[]) => FieldView[] = (views) => views): Promise<FormDef> {
  const ir = buildResource(await loadSpec(crmSpec, repoRoot), "Customer", [operationId], "core");
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  return { format: 1, id: view.id, model: ir.model, operation: ir.operations[operationId]!, layout: view.layout, sections: view.sections.map((section) => ({ ...section, fields: edit(section.fields) })), rules: [], submit: view.submit };
}

const USERS = [
  { value: "u1", label: "Sara Ahmadi", description: "sara@example.com" },
  { value: "u2", label: "Omid Karimi", description: "omid@example.com" },
  { value: "u3", label: "Lena Vogel", description: "lena@example.com" },
  { value: "u4", label: "Jonas Weber", description: "jonas@example.com" },
];
/** A list endpoint as a data source: the first two without a search, what matches with one. */
const searchUsers = () => vi.fn(async ({ search }: { search?: string }) => (search ? USERS.filter((user) => user.label.toLowerCase().includes(search.toLowerCase())) : USERS.slice(0, 2)));
const ADDRESS = { street: "12 Valiasr St", city: "Tehran", country: "IR" };

function mount(form: FormDef, provider: Partial<Parameters<typeof FtgProvider>[0]> = {}, props: Partial<Parameters<typeof FtgForm>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <FtgProvider ui={testUi} {...provider}>
      <FtgForm form={form} onSubmit={onSubmit} {...props} />
    </FtgProvider>,
  );
  const user = userEvent.setup();
  const send = async () => {
    await submitForm(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls.at(-1)?.[0] as Record<string, unknown>;
  };
  return { user, onSubmit, send };
}

const fieldOf = (name: string) => document.querySelector(`[data-ftg-field="${name}"]`) as HTMLElement;
const offered = (name: string) => [...fieldOf(name).querySelectorAll<HTMLElement>("[data-ftg-option]")].map((option) => option.dataset.ftgOption);

describe("a search box for a long list", () => {
  it("asks the data source for what is typed, and sends the ID of what is picked", async () => {
    const form = await crmForm("createCustomer");
    expect(form.sections[0]?.fields.find((view) => view.name === "accountManagerId")).toMatchObject({ widget: "lookup", dataSource: "accountManager.options" });
    const loader = searchUsers();
    const { user, send } = mount(form, { dataSources: { "accountManager.options": loader } });
    const box = within(fieldOf("accountManagerId")).getByRole("combobox") as HTMLInputElement;

    // Opened without typing: the first choices.
    await user.click(box);
    await waitFor(() => expect(offered("accountManagerId")).toEqual(["u1", "u2"]));
    // Typed: the API is asked once the typing pauses, with the text and the form's values.
    await user.type(box, "len");
    await waitFor(() => expect(offered("accountManagerId")).toEqual(["u3"]));
    expect(loader).toHaveBeenLastCalledWith({ field: "accountManagerId", values: expect.objectContaining({ name: "" }), search: "len" });
    expect(loader.mock.calls.filter(([context]) => context.search).map(([context]) => context.search)).toEqual(["len"]);
    // A second line tells two records apart.
    expect(within(fieldOf("accountManagerId")).getByText("lena@example.com")).toBeTruthy();

    await user.click(within(fieldOf("accountManagerId")).getByText("Lena Vogel"));
    expect(box.value).toBe("Lena Vogel");
    expect(fieldOf("accountManagerId").querySelector("[data-ftg-options]")).toBeNull();

    await fillForm(user, { name: "Acme", address: ADDRESS, contractStart: "2026-01-01", contractEnd: "2026-12-31" });
    expect(await send()).toMatchObject({ name: "Acme", accountManagerId: "u3" });
  });

  it("is driven from the keyboard, and can be cleared", async () => {
    const form = await crmForm("createCustomer");
    const { user } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    const box = within(fieldOf("accountManagerId")).getByRole("combobox") as HTMLInputElement;
    await user.click(box);
    await user.type(box, "ar");
    await waitFor(() => expect(offered("accountManagerId")).toEqual(["u1", "u2"]));
    await user.keyboard("{ArrowDown}{Enter}");
    // Enter picked the second match and did not send the form.
    expect(box.value).toBe("Omid Karimi");
    await user.click(box);
    await user.keyboard("{Escape}");
    expect(fieldOf("accountManagerId").querySelector("[data-ftg-options]")).toBeNull();

    await user.click(within(fieldOf("accountManagerId")).getByRole("button", { name: "Clear" }));
    expect(box.value).toBe("");
    await submitForm(user);
    await waitFor(() => expect(within(fieldOf("accountManagerId")).getByRole("alert")).toBeTruthy());
  });

  it("shows the name behind the ID of a record being edited, though the first page does not hold it", async () => {
    const form = await crmForm("updateCustomer");
    const record = { id: "c1", name: "Acme", accountManager: { id: "u9", name: "Zoe Farahani" }, address: ADDRESS, contractStart: "2026-01-01", contractEnd: "2026-12-31", version: 2 };
    const { send } = mount(form, { dataSources: { "accountManager.options": searchUsers() } }, { initial: record });
    await waitFor(() => expect((within(fieldOf("accountManagerId")).getByRole("combobox") as HTMLInputElement).value).toBe("Zoe Farahani"));
    expect(await send()).toMatchObject({ accountManagerId: "u9", version: 2 });
  });

  it("narrows the list itself when the data source cannot search", async () => {
    const form = await crmForm("createCustomer");
    const plain = vi.fn(async () => USERS);
    const { user } = mount(form, { dataSources: { "accountManager.options": plain } });
    const box = within(fieldOf("accountManagerId")).getByRole("combobox");
    await user.click(box);
    await waitFor(() => expect(offered("accountManagerId")).toHaveLength(4));
    await user.type(box, "weber");
    await waitFor(() => expect(offered("accountManagerId")).toEqual(["u4"]));
    await user.clear(box);
    await user.type(box, "zzz");
    await waitFor(() => expect(within(fieldOf("accountManagerId")).getByText("No matches")).toBeTruthy());
  });

  it("is what a generated data source answers: the list endpoint, asked through its search parameter", async () => {
    const def = planOptions(await loadSpec(crmSpec, repoRoot), "accountManager.options", "core", "listUsers")!.def;
    expect(def).toMatchObject({ path: "/users", description: "email", search: { param: "q" } });
    const request = vi.fn(async () => ({ status: 200, data: { items: [{ id: "u3", name: "Lena Vogel", email: "lena@example.com" }], total: 1 } }));
    const load = optionsLoader(def, () => ({ core: { request } }));
    expect(await load({ field: "accountManagerId", values: {}, search: " len " })).toEqual([{ value: "u3", label: "Lena Vogel", description: "lena@example.com" }]);
    expect(request).toHaveBeenLastCalledWith({ method: "GET", path: "/users?page=0&size=50&q=len" });
    await load({ field: "accountManagerId", values: {} });
    expect(request).toHaveBeenLastCalledWith({ method: "GET", path: "/users?page=0&size=50" });
  });
});

describe("a picker in a dialog", () => {
  const asPicker = (views: FieldView[]) => views.map((view) => (view.name === "accountManagerId" ? { ...view, widget: "record-picker" } : view));

  it("opens a list to search, and keeps what is picked on the button", async () => {
    const form = await crmForm("createCustomer", asPicker);
    const { user, send } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    const field = fieldOf("accountManagerId");
    expect(field.querySelector('[data-ftg-widget="record-picker"]')).not.toBeNull();
    await user.click(within(field).getByRole("button", { name: /Choose/ }));
    const list = await waitFor(() => screen.getByRole("listbox", { name: "Account manager" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "jon");
    await waitFor(() => expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Jonas Weberjonas@example.com"]));
    await user.click(within(list).getByRole("option"));
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Account manager" })).toBeNull());
    expect(within(field).getByRole("button", { name: /Jonas Weber/ })).toBeTruthy();

    await fillForm(user, { name: "Acme", address: ADDRESS, contractStart: "2026-01-01", contractEnd: "2026-12-31" });
    expect((await send()).accountManagerId).toBe("u4");
  });

  it("is filled by the test helper, and is a search box in a kit without a dialog", async () => {
    const form = await crmForm("createCustomer", asPicker);
    const { user, send } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    await fillForm(user, { name: "Acme", accountManagerId: "u2", address: ADDRESS, contractStart: "2026-01-01", contractEnd: "2026-12-31" });
    expect((await send()).accountManagerId).toBe("u2");
    cleanup();

    const bare: FtgUiContract = { ...testUi, Dialog: undefined };
    render(
      <FtgProvider ui={bare} dataSources={{ "accountManager.options": searchUsers() }}>
        <FtgForm form={form} />
      </FtgProvider>,
    );
    expect(fieldOf("accountManagerId").querySelector('[data-ftg-widget="lookup"]')).not.toBeNull();
  });
});

describe("a file", () => {
  const pdf = (name = "contract.pdf", size = 1200) => new File([new Uint8Array(size)], name, { type: "application/pdf" });

  it("is sent with the form as form data when the endpoint takes it that way", async () => {
    const form = await crmForm("uploadCustomerDocument");
    expect(form.operation.encoding).toBe("multipart");
    const view = form.sections[0]?.fields.find((entry) => entry.name === "file");
    // What the spec says a file may be (x-file) became the widget's limits.
    expect(view).toMatchObject({ widget: "file", options: { accept: "application/pdf,image/png,image/jpeg", maxSize: 5242880 } });

    const request = vi.fn(async () => ({ status: 201, data: { id: "d1" } }));
    const onSuccess = vi.fn();
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }}>
        <FtgForm form={form} params={{ id: "c1" }} onSuccess={onSuccess} />
      </FtgProvider>,
    );
    const user = userEvent.setup();
    const input = fieldOf("file").querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe("application/pdf,image/png,image/jpeg");

    // Nothing chosen: the model asks for the file.
    await fillForm(user, { title: "Signed contract", kind: "contract" });
    await submitForm(user);
    await waitFor(() => expect(within(fieldOf("file")).getByRole("alert")).toBeTruthy());
    expect(request).not.toHaveBeenCalled();

    // Too large: said at once, and not kept.
    await user.upload(input, pdf("huge.pdf", 6 * 1024 * 1024));
    expect(fieldOf("file").querySelector("[data-ftg-file-problem]")?.textContent).toBe("Files larger than 5.0 MB are not accepted.");
    expect(fieldOf("file").querySelector("[data-ftg-file]")).toBeNull();

    await fillForm(user, { file: pdf() });
    expect(fieldOf("file").querySelector("[data-ftg-file]")?.getAttribute("data-ftg-file")).toBe("contract.pdf");
    expect(fieldOf("file").textContent).toContain("1 KB");
    await submitForm(user);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const sent = (request.mock.calls as unknown as [{ method: string; path: string; body: FormData }][])[0]?.[0] as { method: string; path: string; body: FormData };
    expect(sent.method).toBe("POST");
    expect(sent.path).toBe("/customers/c1/documents");
    expect(sent.body).toBeInstanceOf(FormData);
    expect((sent.body.get("file") as File).name).toBe("contract.pdf");
    expect(sent.body.get("title")).toBe("Signed contract");
    expect(sent.body.get("kind")).toBe("contract");
  });

  const uploadForm = (field: FieldDef, view: Partial<FieldView> = {}): FormDef => {
    const operation: OperationDef = { format: 1, id: "createNote", api: "core", entity: "note", kind: "create", method: "POST", path: "/notes", write: { fields: { attachment: field } }, toForm: [], toWrite: [{ kind: "emptyToNull", field: "attachment" }] };
    return { format: 1, id: "note.create", model: { format: 1, entity: "note", fields: {} }, operation, layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: [{ name: "attachment", widget: "file", label: { key: "a", default: "Attachment" }, ...view }] }], rules: [], submit: { label: { key: "s", default: "Save" } } };
  };

  it("is sent first through an uploader when the field keeps an address or an ID, and the form sends that", async () => {
    const upload = vi.fn(async (file: File) => ({ value: `https://files.example.com/${file.name}`, name: file.name }));
    const { user, send } = mount(uploadForm({ type: "string", required: false, format: "uri" }, { options: { upload: "files" } }), { uploaders: { files: upload } });
    await fillForm(user, { attachment: pdf("report.pdf") });
    await waitFor(() => expect(fieldOf("attachment").querySelector("[data-ftg-file]")?.getAttribute("data-ftg-file")).toBe("report.pdf"));
    expect(upload).toHaveBeenCalledWith(expect.any(File), { field: "attachment" });
    expect(await send()).toEqual({ attachment: "https://files.example.com/report.pdf" });
    // Taken out again: nothing is sent for it.
    await user.click(within(fieldOf("attachment")).getByRole("button", { name: "Remove report.pdf" }));
    expect(await send()).toEqual({});
  });

  it("says so when the upload fails or has nowhere to go, and keeps several files up to the model's limit", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = mount(uploadForm({ type: "string", required: false }, { options: { upload: "files" } }), { uploaders: { files: async () => Promise.reject(new Error("offline")) } });
    await fillForm(failing.user, { attachment: pdf() });
    await waitFor(() => expect(fieldOf("attachment").querySelector("[data-ftg-file-problem]")?.textContent).toBe("The file could not be uploaded."));
    cleanup();
    const missing = mount(uploadForm({ type: "string", required: false }, { options: { upload: "files" } }));
    await fillForm(missing.user, { attachment: pdf() });
    await waitFor(() => expect(errors.mock.calls.some(([message]) => String(message).includes('uploader "files"'))).toBe(true));
    errors.mockRestore();
    cleanup();

    const several = mount(uploadForm({ type: "array", required: false, maxItems: 2, items: { type: "string", required: true, format: "binary" } }));
    const input = fieldOf("attachment").querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    await several.user.upload(input, [pdf("a.pdf"), pdf("b.pdf")]);
    expect([...fieldOf("attachment").querySelectorAll<HTMLElement>("[data-ftg-file]")].map((entry) => entry.dataset.ftgFile)).toEqual(["a.pdf", "b.pdf"]);
    expect(input.disabled).toBe(true);
    const sent = (await several.send()).attachment as File[];
    expect(sent.map((file) => file.name)).toEqual(["a.pdf", "b.pdf"]);
  });

  it("travels as form data the way an endpoint reads it, and is never mistaken for an unchanged value", () => {
    const first = pdf("a.pdf");
    const data = toFormData({ title: "T", count: 3, done: false, skipped: null, missing: undefined, file: first, files: [first, pdf("b.pdf")], tags: ["x", "y"], address: { city: "Tehran" } });
    expect(data.get("title")).toBe("T");
    expect(data.get("count")).toBe("3");
    expect(data.get("done")).toBe("false");
    expect(data.has("skipped")).toBe(false);
    expect(data.has("missing")).toBe(false);
    expect((data.get("file") as File).name).toBe("a.pdf");
    expect(data.getAll("files").map((file) => (file as File).name)).toEqual(["a.pdf", "b.pdf"]);
    expect(data.getAll("tags")).toEqual(["x", "y"]);
    expect(data.get("address")).toBe('{"city":"Tehran"}');

    expect(sameValue(first, first)).toBe(true);
    expect(sameValue(first, pdf("a.pdf"))).toBe(false);
    expect(sameValue(null, first)).toBe(false);
    const binary = fieldToZod({ type: "string", required: true, format: "binary" });
    expect(binary.safeParse(first).success).toBe(true);
    expect(binary.safeParse("https://x/y.pdf").success).toBe(true);
    expect(binary.safeParse(null).success).toBe(false);
    expect(binary.safeParse("").success).toBe(false);
    expect([formatSize(900), formatSize(1536), formatSize(5 * 1024 * 1024), formatSize(25 * 1024 * 1024)]).toEqual(["900 B", "2 KB", "5.0 MB", "25 MB"]);
  });
});

describe("a range of dates", () => {
  const asRange = (views: FieldView[]) =>
    views.map((view) => (view.name === "contractStart" ? { ...view, widget: "date-range", options: { end: "contractEnd" } } : view.name === "contractEnd" ? { ...view, widget: "hidden" } : view));

  it("is one control that fills two fields, each sent under its own name", async () => {
    const form = await crmForm("createCustomer", asRange);
    const { user, send } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    expect(fieldOf("contractEnd")).toBeNull();
    const [first, last] = [...fieldOf("contractStart").querySelectorAll<HTMLInputElement>('input[type="date"]')] as [HTMLInputElement, HTMLInputElement];
    await fillForm(user, { name: "Acme", accountManagerId: "u1", address: ADDRESS, contractStart: { start: "2026-03-01", end: "2026-09-30" } });
    expect(first.value).toBe("2026-03-01");
    expect(last.value).toBe("2026-09-30");
    // Each box knows the other: the last day cannot be picked before the first.
    expect(last.min).toBe("2026-03-01");
    expect(first.max).toBe("2026-09-30");
    expect(await send()).toMatchObject({ contractStart: "2026-03-01", contractEnd: "2026-09-30" });
  });

  it("shows what is wrong with the last day under the control", async () => {
    const form = await crmForm("createCustomer", asRange);
    const { user, onSubmit } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    await fillForm(user, { name: "Acme", accountManagerId: "u1", address: ADDRESS, contractStart: "2026-03-01" });
    await submitForm(user);
    await waitFor(() => expect(fieldOf("contractStart").querySelector("[data-ftg-range-end-error]")?.textContent).toBe("Required"));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(fieldOf("contractStart").querySelectorAll('input[type="date"]')[1] as HTMLInputElement, { target: { value: "2026-04-01" } });
    await submitForm(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });

  it("starts from the record on an edit form", async () => {
    const form = await crmForm("updateCustomer", asRange);
    mount(form, { dataSources: { "accountManager.options": searchUsers() } }, { initial: { id: "c1", name: "Acme", accountManager: { id: "u1", name: "Sara Ahmadi" }, address: ADDRESS, contractStart: "2026-01-01", contractEnd: "2026-12-31", version: 1 } });
    await waitFor(() => expect([...fieldOf("contractStart").querySelectorAll<HTMLInputElement>('input[type="date"]')].map((input) => input.value)).toEqual(["2026-01-01", "2026-12-31"]));
  });
});

describe("an object drawn field by field", () => {
  it("is filled like a small form, sent as an object, and puts each error under its own field", async () => {
    const form = await crmForm("createCustomer");
    const address = form.sections[0]?.fields.find((view) => view.name === "address");
    expect(address?.widget).toBe("group");
    expect(address?.columns?.map((column) => [column.name, column.widget])).toEqual([["street", "text"], ["city", "text"], ["postalCode", "text"], ["country", "radio"]]);

    const { user, send, onSubmit } = mount(form, { dataSources: { "accountManager.options": searchUsers() } });
    const group = fieldOf("address").querySelector('[data-ftg-widget="group"]') as HTMLElement;
    expect(within(group).getByText("Iran")).toBeTruthy();
    await fillForm(user, { name: "Acme", accountManagerId: "u1", address: { street: "  12 Valiasr St ", country: "IR" }, contractStart: "2026-01-01", contractEnd: "2026-12-31" });
    await submitForm(user);
    // The city is missing: its own field says so, not the address as a whole.
    await waitFor(() => expect(within(group.querySelector('[data-ftg-cell="city"]') as HTMLElement).getByRole("alert").textContent).toBe("Required"));
    expect(group.querySelector('[data-ftg-cell="street"] [role="alert"]')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();

    await fillForm(user, { address: { city: "Tehran" } });
    // Text inside the object is cleaned like any other; the empty postal code is left out.
    expect((await send()).address).toEqual({ street: "12 Valiasr St", city: "Tehran", country: "IR" });
  });

  it("starts from the record, and takes a server error to the field it names", async () => {
    const form = await crmForm("updateCustomer");
    const request = vi.fn(async ({ method }: { method: string }) =>
      method === "GET"
        ? { status: 200, data: { id: "c1", name: "Acme", accountManager: { id: "u1", name: "Sara Ahmadi" }, address: { ...ADDRESS, postalCode: "1516" }, contractStart: "2026-01-01", contractEnd: "2026-12-31", version: 1 } }
        : { status: 422, data: { message: "Invalid", errors: [{ field: "address.city", message: "Unknown city" }] } },
    );
    render(
      <FtgProvider ui={testUi} apis={{ core: { request } }} dataSources={{ "accountManager.options": searchUsers() }}>
        <FtgForm form={form} params={{ id: "c1" }} />
      </FtgProvider>,
    );
    const user = userEvent.setup();
    await waitFor(() => expect((document.querySelector('[data-ftg-cell="postalCode"] input') as HTMLInputElement).value).toBe("1516"));
    await submitForm(user);
    await waitFor(() => expect(within(document.querySelector('[data-ftg-cell="city"]') as HTMLElement).getByRole("alert").textContent).toBe("Unknown city"));
    expect(document.querySelector('[data-ftg-cell="street"] [role="alert"]')).toBeNull();
  });

  it("leaves out an optional object nobody filled in", () => {
    const steps = [{ kind: "fields", field: "address", steps: [{ kind: "emptyToNull", field: "city" }, { kind: "emptyToNull", field: "street" }] }];
    expect(applyToWrite(steps, { address: { city: "", street: "" } })).toEqual({});
    expect(applyToWrite(steps, { address: { city: "Tehran", street: "" } })).toEqual({ address: { city: "Tehran" } });
    expect(applyToWrite([{ ...steps[0]!, nullable: true }], { address: { city: "" } })).toEqual({ address: null });
    expect(applyToWrite([{ ...steps[0]!, required: true }], { address: { city: "" } })).toEqual({ address: {} });
  });
});
