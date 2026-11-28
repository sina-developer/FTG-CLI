// @vitest-environment jsdom
// Lines in a form, further: a column with rules of its own on each line, lines moved up and
// down, and a list inside a line.
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lineColumns } from "../src/cli/gen/form";
import { pickWidget } from "../src/cli/openapi/ir";
import type { FieldDef, FieldView, FormDef, LineColumnView, OperationDef } from "../src/core";
import { FtgForm, FtgProvider } from "../src/form";
import { lineRules } from "../src/form/rules";
import { buildPayload } from "../src/form/submit";
import { builtinTransforms } from "../src/core";
import { fillForm, submitForm, testUi } from "../src/testing";
import { moveLine } from "../src/widgets/line-items/lines";

afterEach(cleanup);

const label = (text: string) => ({ key: text, default: text });
const lineFields: Record<string, FieldDef> = {
  kind: { type: "enum", required: true, values: ["item", "other"] },
  description: { type: "string", required: true, maxLength: 60 },
  reason: { type: "string", required: false, maxLength: 60 },
  taxable: { type: "boolean", required: true },
  // The API wants a tax code for every line; the form only asks for it on taxable ones.
  taxCode: { type: "string", required: true, maxLength: 4 },
};
const columns: LineColumnView[] = [
  { name: "kind", widget: "select", label: label("Kind"), choices: [{ value: "item", label: label("Item") }, { value: "other", label: label("Other") }] },
  { name: "description", widget: "text", label: label("Description") },
  { name: "reason", widget: "text", label: label("Reason"), visibleWhen: { field: "kind", op: "eq", value: "other" }, requiredWhen: { field: "kind", op: "eq", value: "other" } },
  { name: "taxable", widget: "switch", label: label("Taxable") },
  { name: "taxCode", widget: "text", label: label("Tax code"), visibleWhen: { field: "taxable", op: "eq", value: true }, disabledWhen: { field: "kind", op: "eq", value: "other" } },
];

function linesForm(view: Partial<FieldView> = {}, widget = "line-items"): FormDef {
  const steps = Object.entries(lineFields).filter(([, field]) => field.type !== "boolean").map(([name, field]) => ({ kind: "emptyToNull", field: name, ...(field.required ? { required: true } : {}) }));
  const operation: OperationDef = { format: 1, id: "createInvoice", api: "core", entity: "invoice", kind: "create", method: "POST", path: "/invoices", write: { fields: { lines: { type: "array", required: true, minItems: 1, items: { type: "object", required: true, fields: lineFields } } } }, toForm: [], toWrite: [{ kind: "items", field: "lines", steps }] };
  return { format: 1, id: "invoice.create", model: { format: 1, entity: "invoice", fields: {} }, operation, layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: [{ name: "lines", widget, label: label("Lines"), columns, ...view }] }], rules: [], submit: { label: label("Save") } };
}

function mount(form: FormDef) {
  const onSubmit = vi.fn();
  render(
    <FtgProvider ui={testUi}>
      <FtgForm form={form} onSubmit={onSubmit} />
    </FtgProvider>,
  );
  const user = userEvent.setup();
  const send = async () => {
    await submitForm(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls.at(-1)?.[0] as { lines: Record<string, unknown>[] };
  };
  return { user, onSubmit, send };
}

const lineOf = (index: number) => document.querySelector(`[data-ftg-line="${index}"]`) as HTMLElement;
const cell = (line: number, name: string) => lineOf(line).querySelector(`[data-ftg-cell="${name}"]`) as HTMLElement | null;

describe("a column with rules of its own on each line", () => {
  it("turns the columns' rules into rules the form checks line by line", () => {
    expect(lineRules([{ name: "lines", columns }, { name: "title" }])).toEqual([
      { field: "lines.reason", visibleWhen: { field: "kind", op: "eq", value: "other" }, requiredWhen: { field: "kind", op: "eq", value: "other" } },
      { field: "lines.taxCode", visibleWhen: { field: "taxable", op: "eq", value: true }, disabledWhen: { field: "kind", op: "eq", value: "other" } },
    ]);
    const form = linesForm();
    const check = (lines: Record<string, unknown>[]) => buildPayload(form.operation, lineRules(form.sections[0]!.fields), { lines }, builtinTransforms);
    // A cell that is not shown is neither checked nor sent: no tax code is asked of a line that is not taxable.
    const plain = check([{ kind: "item", description: "Seat", reason: "left over", taxable: false, taxCode: "" }]);
    expect(plain.nested).toEqual({});
    expect(plain.payload).toEqual({ lines: [{ kind: "item", description: "Seat", taxable: false }] });
    // Shown and required by its rule: empty is an error on that cell of that line only.
    const other = check([{ kind: "item", description: "Seat", reason: "", taxable: true, taxCode: "A1" }, { kind: "other", description: "Fee", reason: "", taxable: true, taxCode: "" }]);
    expect(other.nested.lines?.[0]).toBeUndefined();
    expect(Object.keys(other.nested.lines?.[1] ?? {}).sort()).toEqual(["reason", "taxCode"]);
  });

  it("shows, hides and disables cells line by line, and sends what each line shows", async () => {
    const { user, send, onSubmit } = mount(linesForm());
    await fillForm(user, { lines: [{ kind: "item", description: "Seat" }, { kind: "other", description: "Fee" }] });
    // The reason is asked only where the kind is "other".
    expect(cell(0, "reason")?.querySelector("input")).toBeNull();
    expect(cell(1, "reason")?.querySelector("input")).not.toBeNull();
    // Not taxable yet: no tax code on either line.
    expect(cell(0, "taxCode")?.querySelector("input")).toBeNull();

    await submitForm(user);
    await waitFor(() => expect(within(cell(1, "reason") as HTMLElement).getByRole("alert").textContent).toBe("Required"));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(cell(1, "reason")?.querySelector("input") as HTMLInputElement, "Late payment");
    await user.click(within(cell(0, "taxable") as HTMLElement).getByRole("switch"));
    await user.type(cell(0, "taxCode")?.querySelector("input") as HTMLInputElement, "A1");
    // On an "other" line the tax code is shown but cannot be typed.
    await user.click(within(cell(1, "taxable") as HTMLElement).getByRole("switch"));
    expect((cell(1, "taxCode")?.querySelector("input") as HTMLInputElement).disabled).toBe(true);
    await user.click(within(cell(1, "taxable") as HTMLElement).getByRole("switch"));

    expect((await send()).lines).toEqual([
      { kind: "item", description: "Seat", taxable: true, taxCode: "A1" },
      { kind: "other", description: "Fee", reason: "Late payment", taxable: false },
    ]);
  });

  it("works the same in a list drawn as cards", async () => {
    const { user, send } = mount(linesForm({}, "repeater"));
    await fillForm(user, { lines: [{ kind: "item", description: "Seat" }] });
    expect(cell(0, "reason")).toBeNull();
    await fillForm(user, { lines: [] });
    await user.selectOptions(cell(0, "kind")?.querySelector("select") as HTMLSelectElement, "other");
    await user.type((await waitFor(() => cell(0, "reason")?.querySelector("input"))) as HTMLInputElement, "Why");
    expect((await send()).lines).toEqual([{ kind: "other", description: "Seat", reason: "Why", taxable: false }]);
  });
});

describe("the order of lines", () => {
  it("moves one line and leaves the rest in order", () => {
    expect(moveLine(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveLine(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    const same = ["a", "b"];
    expect(moveLine(same, 1, 1)).toBe(same);
    expect(moveLine(same, 0, 5)).toBe(same);
  });

  it("is changed with the arrows of a line, or by dragging it, when the view allows it", async () => {
    const plain = mount(linesForm());
    await fillForm(plain.user, { lines: [{ kind: "item", description: "One" }] });
    // Not asked for: nothing to move with.
    expect(document.querySelector("[data-ftg-line-order]")).toBeNull();
    cleanup();

    const { user, send } = mount(linesForm({ options: { reorder: true } }));
    await fillForm(user, { lines: [{ kind: "item", description: "One" }, { kind: "item", description: "Two" }, { kind: "item", description: "Three" }] });
    const order = () => [0, 1, 2].map((index) => (cell(index, "description")?.querySelector("input") as HTMLInputElement).value);
    expect((within(lineOf(0)).getByRole("button", { name: "Move line 1 up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(lineOf(2)).getByRole("button", { name: "Move line 3 down" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(lineOf(2)).getByRole("button", { name: "Move line 3 up" }));
    expect(order()).toEqual(["One", "Three", "Two"]);
    // Dragged: the first line dropped on the last.
    fireEvent.dragStart(lineOf(0));
    fireEvent.dragOver(lineOf(2));
    fireEvent.drop(lineOf(2));
    expect(order()).toEqual(["Three", "Two", "One"]);
    expect((await send()).lines.map((line) => line.description)).toEqual(["Three", "Two", "One"]);
  });

  it("is there for cards as well", async () => {
    const { user } = mount(linesForm({ options: { reorder: true } }, "repeater"));
    await fillForm(user, { lines: [{ kind: "item", description: "One" }, { kind: "item", description: "Two" }] });
    await user.click(within(lineOf(0)).getByRole("button", { name: "Move line 1 down" }));
    expect((cell(0, "description")?.querySelector("input") as HTMLInputElement).value).toBe("Two");
  });
});

describe("a list inside a line", () => {
  const text = (more: Partial<FieldDef> = {}): FieldDef => ({ type: "string", required: false, ...more });
  const stops: FieldDef = { type: "array", required: false, items: { type: "object", required: true, fields: { city: text({ required: true }), note: text() } } };
  const legs: FieldDef = { type: "array", required: true, items: { type: "object", required: true, fields: { carrier: text({ required: true }), stops } } };

  it("gets cards, which have room for it, and is described one level down", () => {
    // A grid has no room for a list in a cell: such a list of objects is drawn as cards.
    expect(pickWidget(legs, "legs").name).toBe("repeater");
    expect(pickWidget({ type: "array", required: false, items: { type: "object", required: true, fields: { city: text() } } }, "stops").name).toBe("line-items");
    const said: Record<string, string> = {};
    const described = lineColumns("trip", "legs", legs.items?.fields ?? {}, (key, value) => (said[key] = value));
    const inner = described.find((column) => column.name === "stops");
    expect(inner).toMatchObject({ widget: "line-items" });
    expect(inner?.columns?.map((column) => [column.name, column.widget, column.label.key])).toEqual([["city", "text", "trip.field.legs.stops.city"], ["note", "text", "trip.field.legs.stops.note"]]);
    expect(said["trip.field.legs.stops.city"]).toBe("City");
  });

  it("is filled inside its line and sent as a list inside that line", async () => {
    const operation: OperationDef = {
      format: 1,
      id: "createTrip",
      api: "core",
      entity: "trip",
      kind: "create",
      method: "POST",
      path: "/trips",
      write: { fields: { legs } },
      toForm: [],
      toWrite: [{ kind: "items", field: "legs", steps: [{ kind: "emptyToNull", field: "carrier", required: true }, { kind: "items", field: "stops", steps: [{ kind: "emptyToNull", field: "city", required: true }, { kind: "emptyToNull", field: "note" }] }] }],
    };
    const view: FieldView = {
      name: "legs",
      widget: "repeater",
      label: label("Legs"),
      columns: [
        { name: "carrier", widget: "text", label: label("Carrier") },
        { name: "stops", widget: "line-items", label: label("Stops"), columns: [{ name: "city", widget: "text", label: label("City") }, { name: "note", widget: "text", label: label("Note") }] },
      ],
    };
    const form: FormDef = { format: 1, id: "trip.create", model: { format: 1, entity: "trip", fields: {} }, operation, layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: [view] }], rules: [], submit: { label: label("Save") } };
    const { user, send } = mount(form);
    await fillForm(user, { legs: [{ carrier: "Rail" }] });
    const inner = lineOf(0).querySelector('[data-ftg-cell="stops"]') as HTMLElement;
    await user.click(within(inner).getByRole("button", { name: "Add line" }));
    await user.click(within(inner).getByRole("button", { name: "Add line" }));
    const cities = inner.querySelectorAll<HTMLInputElement>('[data-ftg-cell="city"] input');
    await user.type(cities[0] as HTMLInputElement, "Tabriz");
    await user.type(cities[1] as HTMLInputElement, "Qazvin");
    await user.type(inner.querySelectorAll<HTMLInputElement>('[data-ftg-cell="note"] input')[1] as HTMLInputElement, "Lunch");
    // The empty note of the first stop is left out, like any empty optional field.
    expect((await send()) as unknown).toEqual({ legs: [{ carrier: "Rail", stops: [{ city: "Tabriz" }, { city: "Qazvin", note: "Lunch" }] }] });
  });
});
