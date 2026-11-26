// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyToForm, applyToWrite, shapeToZod, type FormDef } from "../src/core";
import { FtgForm, FtgProvider, FtgSubmitError, type ApiClient, type WidgetProps } from "../src/form";
import { exampleForm, stubUi } from "./helpers";

afterEach(cleanup);

const countries = async () => [
  { value: "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11", label: "Iran" },
  { value: "5c9d2d1a-3b7e-4e55-8f43-0a1c2b3d4e5f", label: "Germany" },
];

function mount(form: FormDef, props: Partial<Parameters<typeof FtgForm>[0]> = {}, provider: { apis?: Record<string, ApiClient>; locale?: string; widgets?: Record<string, (props: WidgetProps) => React.ReactNode> } = {}) {
  return render(
    <FtgProvider ui={stubUi} dataSources={{ "country.options": countries }} {...provider}>
      <FtgForm form={form} {...props} />
    </FtgProvider>,
  );
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/First name/), "Sara");
  await user.type(screen.getByLabelText(/Last name/), "Ahmadi");
  await user.type(screen.getByLabelText(/Email/), "sara@example.com");
  await user.click(screen.getByLabelText("Active"));
  await waitFor(() => expect(screen.getByRole("option", { name: "Iran" })).toBeTruthy());
  await user.selectOptions(screen.getByLabelText(/Country/), "Iran");
}

describe("<FtgForm> for createUser", () => {
  it("renders every field of the write shape with its label", async () => {
    mount(await exampleForm("createUser"));
    for (const label of [/First name/, /Last name/, /Email/, /Phone/, /Birth date/, /Country/, /Salary/]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Create user" })).toBeTruthy();
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).type).toBe("email");
    expect((screen.getByLabelText(/Birth date/) as HTMLInputElement).type).toBe("date");
  });

  it("shows required errors on an empty submit, focuses the first one and does not call the API", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    mount(await exampleForm("createUser"), { onSubmit });
    await user.click(screen.getByRole("button", { name: "Create user" }));

    const alerts = await screen.findAllByRole("alert");
    // firstName, lastName, email, status, countryId are required; phone, birthDate, salary are not.
    expect(alerts.map((alert) => alert.textContent)).toEqual(["Required", "Required", "Required", "Required", "Required"]);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/First name/).getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/First name/)));
  });

  it("submits a payload that matches the write shape", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const form = await exampleForm("createUser");
    mount(form, { onSubmit });
    await fillRequired(user);
    // Persian digits in a phone number are normalized before validation and submission.
    await user.type(screen.getByLabelText(/Phone/), "+۹۸۹۱۲۱۲۳۴۵۶۷");
    await user.type(screen.getByLabelText(/Salary/), "۲۵۰۰۰");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0];
    expect(payload).toEqual({
      firstName: "Sara",
      lastName: "Ahmadi",
      email: "sara@example.com",
      phone: "+989121234567",
      status: "active",
      birthDate: null, // nullable and left empty: sent as null, not ""
      countryId: "0b0e3c1e-8d1f-4f0a-9a57-6f5d2f1f9a11",
      salary: 25000,
    });
    const write = form.operation.write;
    expect(shapeToZod(write).safeParse(payload).success).toBe(true);
    expect(Object.keys(payload).every((key) => key in write.fields)).toBe(true);
  });

  it("validates constraints from the spec", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    mount(await exampleForm("createUser"), { onSubmit });
    await fillRequired(user);
    await user.clear(screen.getByLabelText(/Email/));
    await user.type(screen.getByLabelText(/Email/), "not-an-email");
    await user.type(screen.getByLabelText(/Phone/), "12");
    await user.type(screen.getByLabelText(/Salary/), "-5");
    await user.click(screen.getByRole("button", { name: "Create user" }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual(["Enter a valid email address", "Invalid format", "Must be 0 or more"]);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends the request through the project's API client", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({ status: 201, data: { id: "u1" } }));
    const onSuccess = vi.fn();
    mount(await exampleForm("createUser"), { onSuccess }, { apis: { core: { request } } });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", path: "/users", body: expect.objectContaining({ email: "sara@example.com" }) }));
    expect(onSuccess.mock.calls[0]?.[0]).toEqual({ id: "u1" });
  });

  it("puts server validation errors on the right fields", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({
      status: 422,
      data: { message: "Validation failed", errors: [{ field: "email", code: "taken", message: "This email is already used" }, { field: "audit.note", message: "Not allowed" }] },
    }));
    mount(await exampleForm("createUser"), {}, { apis: { core: { request } } });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Create user" }));

    const email = screen.getByLabelText(/Email/);
    await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
    expect(document.getElementById(email.getAttribute("aria-describedby") ?? "")?.textContent).toBe("This email is already used");
    // An error for a field the form does not show goes to the form-level summary.
    expect(screen.getByText("audit: Not allowed")).toBeTruthy();
    expect(screen.getByLabelText(/First name/).getAttribute("aria-invalid")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  it("accepts FtgSubmitError from a custom onSubmit and reports other failures at form level", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new FtgSubmitError(422, { errors: [{ field: "lastName", message: "Too common" }] }))
      .mockRejectedValueOnce(new FtgSubmitError(500, {}));
    mount(await exampleForm("createUser"), { onSubmit });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Create user" }));
    expect(await screen.findByText("Too common")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create user" }));
    expect(await screen.findByText("Could not save. Try again.")).toBeTruthy();
  });

  it("translates through the project catalog, then the built-in one", async () => {
    render(
      <FtgProvider ui={stubUi} locale="fa" messages={{ "user.field.firstName": "نام" }} dataSources={{ "country.options": countries }}>
        <FtgForm form={await exampleForm("createUser")} onSubmit={vi.fn()} />
      </FtgProvider>,
    );
    expect(screen.getByLabelText(/نام/)).toBeTruthy();
    // No Persian text for this key in the project catalog: the schema default is shown.
    expect(screen.getByLabelText(/Last name/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Create user" }));
    expect((await screen.findAllByRole("alert"))[0]?.textContent).toBe("الزامی است");
  });
});

describe("re-rendering", () => {
  it("keeps what was typed when the parent re-renders with new prop objects", async () => {
    const user = userEvent.setup();
    const form = await exampleForm("createUser");
    const onSubmit = vi.fn();
    function Parent() {
      const [count, setCount] = useState(0);
      return (
        // Inline objects on purpose: this is how providers are usually written.
        <FtgProvider ui={stubUi} apis={{ core: { request: async () => ({ status: 201, data: {} }) } }} dataSources={{ "country.options": countries }}>
          <button type="button" onClick={() => setCount(count + 1)}>{`rerender ${count}`}</button>
          <FtgForm form={form} onSubmit={onSubmit} />
        </FtgProvider>
      );
    }
    render(<Parent />);
    await user.type(screen.getByLabelText(/First name/), "Sara");
    await user.click(screen.getByRole("button", { name: "rerender 0" }));
    await user.click(screen.getByRole("button", { name: "rerender 1" }));
    expect((screen.getByLabelText(/First name/) as HTMLInputElement).value).toBe("Sara");
  });

  it("refills when a different record is passed", async () => {
    const form = await exampleForm("updateUser");
    const base = { firstName: "Sara", lastName: "Ahmadi", email: "sara@example.com", status: "active", country: { id: "c1", name: "Iran" }, version: 1 };
    const view = (record: Record<string, unknown>) => (
      <FtgProvider ui={stubUi} dataSources={{ "country.options": countries }}>
        <FtgForm form={form} initial={record} params={{ id: "1" }} onSubmit={vi.fn()} />
      </FtgProvider>
    );
    const { rerender } = render(view(base));
    expect((screen.getByLabelText(/First name/) as HTMLInputElement).value).toBe("Sara");
    // The same record as a new object: nothing to refill.
    rerender(view({ ...base }));
    expect((screen.getByLabelText(/First name/) as HTMLInputElement).value).toBe("Sara");
    rerender(view({ ...base, firstName: "Sarah", version: 2 }));
    await waitFor(() => expect((screen.getByLabelText(/First name/) as HTMLInputElement).value).toBe("Sarah"));
  });
});

describe("layouts", () => {
  it("wizard validates each step before moving on", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    mount(await exampleForm("createUser", "wizard"), { onSubmit });
    expect(screen.getByText(/Step 1 of 2/)).toBeTruthy();
    expect(screen.queryByLabelText(/Phone/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect((await screen.findAllByRole("alert")).length).toBe(5);
    expect(screen.getByText(/Step 1 of 2/)).toBeTruthy();

    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Step 2 of 2/)).toBeTruthy();
    expect(screen.getByLabelText(/Phone/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ firstName: "Sara", phone: null });
  });

  it("tabs jump to the tab with the first error", async () => {
    const user = userEvent.setup();
    mount(await exampleForm("createUser", "tabs"), { onSubmit: vi.fn() });
    await user.click(screen.getByRole("tab", { name: "Additional details" }));
    expect(screen.queryByLabelText(/First name/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create user" }));
    expect(await screen.findByLabelText(/First name/)).toBeTruthy();
  });
});

describe("edit form (updateUser)", () => {
  const record = {
    id: "u1",
    firstName: "Sara",
    lastName: "Ahmadi",
    email: "sara@example.com",
    phone: null,
    status: "suspended",
    birthDate: "1990-03-05",
    country: { id: "5c9d2d1a-3b7e-4e55-8f43-0a1c2b3d4e5f", name: "Germany" },
    salary: 1200,
    createdAt: "2026-01-01T00:00:00Z",
    version: 7,
  };

  it("maps the read shape to form values and back to the write shape", async () => {
    const form = await exampleForm("updateUser");
    const operation = form.operation;
    const values = applyToForm(operation.toForm, record);
    expect(values).toMatchObject({ countryId: record.country.id, version: 7, birthDate: "1990-03-05" });
    expect(values).not.toHaveProperty("country");
    const payload = applyToWrite(operation.toWrite, values);
    expect(shapeToZod(operation.write).safeParse(payload).success).toBe(true);
  });

  it("loads the record through the paired GET, prefills, and sends the version back", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async ({ method }: { method: string }) => (method === "GET" ? { status: 200, data: record } : { status: 200, data: record }));
    mount(await exampleForm("updateUser"), { params: { id: "u1" } }, { apis: { core: { request } } });
    expect(screen.getByRole("status").textContent).toBe("Loading…");

    const firstName = (await screen.findByLabelText(/First name/)) as HTMLInputElement;
    await waitFor(() => expect(firstName.value).toBe("Sara"));
    expect(request).toHaveBeenCalledWith({ method: "GET", path: "/users/u1" });
    expect((screen.getByLabelText("Suspended") as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect((screen.getByLabelText(/Country/) as HTMLSelectElement).value).toBe(record.country.id));
    // `version` is hidden: kept in form state, never drawn.
    expect(screen.queryByLabelText(/Version/)).toBeNull();

    await user.clear(firstName);
    await user.type(firstName, "Sarah");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1]?.[0]).toMatchObject({ method: "PUT", path: "/users/u1", body: { firstName: "Sarah", version: 7, countryId: record.country.id, phone: null } });
  });

  it("reports a stale version as a conflict", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({ status: 409, data: {} }));
    mount(await exampleForm("updateUser"), { initial: record, params: { id: "u1" } }, { apis: { core: { request } } });
    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Someone else changed this record/)).toBeTruthy();
  });
});

describe("extending the engine", () => {
  it("draws a project widget registered by name, and rules hide fields from the payload", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const base = await exampleForm("createUser");
    const form: FormDef = {
      ...base,
      sections: base.sections.map((section) => ({
        ...section,
        fields: section.fields.map((view) => (view.name === "birthDate" ? { ...view, widget: "jalali-date" } : view)),
      })),
      rules: [{ field: "salary", visibleWhen: { field: "status", op: "eq", value: "active" } }],
    };
    const JalaliDate = (props: WidgetProps) => (
      <input id={props.id} data-testid="jalali" value={String(props.value ?? "")} onChange={(event) => props.onChange(event.target.value)} />
    );
    mount(form, { onSubmit }, { widgets: { "jalali-date": JalaliDate } });

    expect(screen.getByTestId("jalali")).toBeTruthy();
    expect(screen.queryByLabelText(/Salary/)).toBeNull();
    await fillRequired(user);
    expect(await screen.findByLabelText(/Salary/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Salary/), "900");
    await user.click(screen.getByLabelText("Suspended"));
    expect(screen.queryByLabelText(/Salary/)).toBeNull();

    await user.type(screen.getByTestId("jalali"), "2026-11-26");
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ birthDate: "2026-11-26", status: "suspended" });
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty("salary");
  });
});
