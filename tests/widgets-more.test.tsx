// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyToForm, applyToWrite, fieldToZod, type FieldDef, type FieldView, type FormDef, type OperationDef, type WidgetProps } from "../src/core";
import { FtgForm, FtgProvider } from "../src/form";
import { fillForm, getControl, invalidFields, submitForm, testUi } from "../src/testing";
import { formatIsoDuration, fromMinutes, parseIsoDuration, splitDuration, toMinutes } from "../src/widgets/duration/duration";
import { formatJalali, isLeapJalaliYear, isoToJalali, jalaliMonthLength, jalaliToIso, parseJalali, toGregorian, toJalali } from "../src/widgets/jalali-date/jalali";
import { caretAfter, fitRaw, formatMask, maskHint, parseMask, unmask } from "../src/widgets/masked/mask";
import { metasFor } from "../src/widgets/metas";
import { slugify } from "../src/widgets/slug/widget";
import { orderTree } from "../src/widgets/tree-select/tree";
import type { Option } from "../src/widgets/types";

afterEach(cleanup);

type Fields = Record<string, FieldDef>;
const label = (text: string) => ({ key: text, default: text });
const view = (name: string, widget: string, extra: Partial<FieldView> = {}): FieldView => ({ name, widget, label: label(name), ...extra });

/** A create form made by hand: the fields and views a test names, and the usual clean-up on submit. */
function formOf(fields: Fields, views: FieldView[], extra: Partial<OperationDef> = {}): FormDef {
  const operation: OperationDef = {
    format: 1,
    id: "createThing",
    api: "core",
    entity: "thing",
    kind: "create",
    method: "POST",
    path: "/things",
    write: { fields },
    toForm: [],
    toWrite: Object.entries(fields)
      .filter(([, field]) => field.type !== "boolean")
      .map(([name, field]) => ({ kind: "emptyToNull", field: name, ...(field.required ? { required: true } : {}) })),
    ...extra,
  };
  return { format: 1, id: "thing.create", model: { format: 1, entity: "thing", fields: {} }, operation, layout: { type: "grid", columns: 1 }, sections: [{ id: "main", fields: views }], rules: [], submit: { label: label("Save") } };
}

function mount(form: FormDef, provider: Partial<Parameters<typeof FtgProvider>[0]> = {}, props: Partial<Parameters<typeof FtgForm>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <FtgProvider ui={testUi} {...provider}>
      <FtgForm form={form} onSubmit={onSubmit} {...props} />
    </FtgProvider>,
  );
  const user = userEvent.setup();
  /** Sends the form and gives back the request body. */
  const send = async () => {
    await submitForm(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls.at(-1)?.[0] as Record<string, unknown>;
  };
  return { user, onSubmit, send };
}

const widgetOf = (name: string) => document.querySelector(`[data-ftg-field="${name}"]`) as HTMLElement;
const chips = (name: string) => [...widgetOf(name).querySelectorAll<HTMLElement>("[data-ftg-chip]")].map((chip) => chip.dataset.ftgChip);
const text = { type: "string", required: false } satisfies FieldDef;
const listOf = (items: FieldDef, extra: Partial<FieldDef> = {}): FieldDef => ({ type: "array", required: false, items, ...extra });

// ---------------------------------------------------------------- the Persian calendar

describe("the Persian calendar", () => {
  it("converts days both ways, leap years included", () => {
    const pairs: [string, string][] = [
      ["1979-02-11", "1357/11/22"],
      ["2021-03-20", "1399/12/30"],
      ["2021-03-21", "1400/01/01"],
      ["2024-03-20", "1403/01/01"],
      ["2025-03-20", "1403/12/30"],
      ["2025-03-21", "1404/01/01"],
      ["2026-03-20", "1404/12/29"],
      ["2026-03-21", "1405/01/01"],
      ["2026-11-27", "1405/09/06"],
    ];
    for (const [iso, jalali] of pairs) {
      expect(formatJalali(isoToJalali(iso)!), iso).toBe(jalali);
      expect(jalaliToIso(parseJalali(jalali)!), jalali).toBe(iso);
    }
    expect([1399, 1403, 1408].map(isLeapJalaliYear)).toEqual([true, true, true]);
    expect([1400, 1404, 1405].map(isLeapJalaliYear)).toEqual([false, false, false]);
    expect([jalaliMonthLength(1405, 1), jalaliMonthLength(1405, 7), jalaliMonthLength(1405, 12), jalaliMonthLength(1403, 12)]).toEqual([31, 30, 29, 30]);
  });

  it("agrees with itself on every day of sixty years", () => {
    const day = 86_400_000;
    let previous = toJalali(1989, 12, 31);
    for (let time = Date.UTC(1990, 0, 1); time <= Date.UTC(2050, 0, 1); time += day) {
      const date = new Date(time);
      const [gy, gm, gd] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
      const jalali = toJalali(gy, gm, gd);
      expect(toGregorian(jalali.jy, jalali.jm, jalali.jd)).toEqual({ gy, gm, gd });
      // Each day follows the one before: the next day of the month, or the first of the next month or year.
      const next = jalali.jd === previous.jd + 1 && jalali.jm === previous.jm && jalali.jy === previous.jy;
      const turn = jalali.jd === 1 && previous.jd === jalaliMonthLength(previous.jy, previous.jm) && (jalali.jm === previous.jm + 1 || (jalali.jm === 1 && previous.jm === 12 && jalali.jy === previous.jy + 1));
      expect(next || turn, `${gy}-${gm}-${gd}`).toBe(true);
      previous = jalali;
    }
  });

  it("reads what a person types and refuses days that do not exist", () => {
    expect(parseJalali("1405/1/5")).toEqual({ jy: 1405, jm: 1, jd: 5 });
    expect(parseJalali("۱۴۰۵-۰۹-۰۶")).toEqual({ jy: 1405, jm: 9, jd: 6 });
    expect(parseJalali("1405/12/30")).toBeNull();
    expect(parseJalali("1403/12/30")).toEqual({ jy: 1403, jm: 12, jd: 30 });
    expect(parseJalali("1405/13/01")).toBeNull();
    expect(parseJalali("soon")).toBeNull();
    expect(isoToJalali("2026-02-30")).toBeNull();
  });

  it("shows a Gregorian value as a Persian date, and sends back a Gregorian one", async () => {
    const form = formOf({ birthDate: { type: "date", required: true } }, [view("birthDate", "jalali-date")]);
    const { user, send } = mount(form);
    const box = getControl("birthDate") as HTMLInputElement;
    await user.type(box, "1405/9/6");
    await user.tab();
    // Rewritten the standard way once the box is left.
    expect(box.value).toBe("1405/09/06");
    expect(await send()).toEqual({ birthDate: "2026-11-27" });
  });

  it("flags a day that does not exist instead of sending it", async () => {
    const form = formOf({ birthDate: { type: "date", required: false } }, [view("birthDate", "jalali-date")]);
    const { user, onSubmit } = mount(form);
    await user.type(getControl("birthDate"), "1405/12/30");
    await submitForm(user);
    await waitFor(() => expect(invalidFields()).toEqual(["birthDate"]));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("picks a day from the calendar, moving by month and year", async () => {
    const form = formOf({ birthDate: { type: "date", required: true } }, [view("birthDate", "jalali-date")], { toForm: [{ kind: "copy", field: "birthDate" }] });
    const { user, send } = mount(form, {}, { initial: { birthDate: "2026-11-27" } });
    const box = getControl("birthDate") as HTMLInputElement;
    await waitFor(() => expect(box.value).toBe("1405/09/06"));

    await user.click(screen.getByRole("button", { name: "Open calendar" }));
    const title = () => document.querySelector("[data-ftg-calendar-title]")?.textContent;
    // Opens on the month of the chosen day, with that day marked.
    expect(title()).toBe("Azar 1405");
    expect(document.querySelector('[data-ftg-day="6"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll("[data-ftg-day]")).toHaveLength(30);

    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(title()).toBe("Dey 1405");
    await user.click(screen.getByRole("button", { name: "Previous year" }));
    expect(title()).toBe("Dey 1404");
    await user.click(document.querySelector('[data-ftg-day="11"]') as HTMLElement);
    // Choosing a day closes the calendar and fills the box.
    expect(document.querySelector("[data-ftg-calendar]")).toBeNull();
    expect(box.value).toBe("1404/10/11");
    expect(await send()).toEqual({ birthDate: "2026-01-01" });
  });

  it("draws the calendar in Persian for a Persian user, and closes on Escape", async () => {
    const form = formOf({ birthDate: { type: "date", required: false } }, [view("birthDate", "jalali-date")], { toForm: [{ kind: "copy", field: "birthDate" }] });
    const { user } = mount(form, { locale: "fa" }, { initial: { birthDate: "2026-03-21" } });
    await user.click(screen.getByRole("button", { name: "باز کردن تقویم" }));
    expect(document.querySelector("[data-ftg-calendar-title]")?.textContent).toBe("فروردین ۱۴۰۵");
    expect(document.querySelector('[data-ftg-day="1"]')?.textContent).toBe("۱");
    // The first of Farvardin 1405 is a Saturday: nothing comes before it in the first week.
    expect(document.querySelector('[data-ftg-day="1"]')?.previousElementSibling?.textContent).toBe("ج");
    await user.keyboard("{Escape}");
    expect(document.querySelector("[data-ftg-calendar]")).toBeNull();
  });
});

// ---------------------------------------------------------------- small helpers

describe("the helpers behind the inputs", () => {
  it("lays text into a mask and takes it out again", () => {
    const card = parseMask("####-####-####-####");
    expect(card.size).toBe(16);
    expect(maskHint(card)).toBe("____-____-____-____");
    expect(formatMask(card, "12345")).toBe("1234-5");
    expect(formatMask(card, "")).toBe("");
    expect(unmask(card, "1234-5678-9")).toBe("123456789");
    // Persian digits and stray characters.
    expect(unmask(card, "۱۲۳۴ x 5")).toBe("12345");
    expect(fitRaw(card, "1234567890123456789")).toBe("1234567890123456");

    const plate = parseMask("AA-###");
    expect(formatMask(plate, unmask(plate, "ab1x23"))).toBe("ab-123");

    // Fixed text at the start is stepped over whole, as shown or pasted without its spaces.
    const phone = parseMask("+98 ### ### ####");
    expect(phone.prefix).toBe("+98 ");
    expect(formatMask(phone, "9121234567")).toBe("+98 912 123 4567");
    expect(unmask(phone, "+98 912 123 4567")).toBe("9121234567");
    expect(unmask(phone, "+989121234567")).toBe("9121234567");
    expect(unmask(phone, "9")).toBe("9");
    // A value kept without the mask is never mistaken for one that starts with the fixed text.
    expect(fitRaw(phone, "9891234567")).toBe("9891234567");
    // An escaped pattern character is fixed text.
    expect(formatMask(parseMask("\\A-##"), "12")).toBe("A-12");

    // The caret lands behind the character just typed, past any fixed text before it.
    expect(caretAfter(card, "1234-5", 4)).toBe(4);
    expect(caretAfter(card, "1234-5", 5)).toBe(6);
    expect(caretAfter(phone, "+98 9", 0)).toBe(4);
  });

  it("reads and writes lengths of time", () => {
    expect(parseIsoDuration("PT1H30M")).toBe(90);
    expect(parseIsoDuration("P1DT2H")).toBe(26 * 60);
    expect(parseIsoDuration("PT45S")).toBe(0.75);
    expect(parseIsoDuration("P1M")).toBeNull();
    expect(parseIsoDuration("1:30")).toBeNull();
    expect([formatIsoDuration(90), formatIsoDuration(120), formatIsoDuration(0), formatIsoDuration(5)]).toEqual(["PT1H30M", "PT2H", "PT0M", "PT5M"]);
    expect(splitDuration("PT1H30M", "iso")).toEqual({ hours: "1", minutes: "30" });
    expect(splitDuration(5400, "seconds")).toEqual({ hours: "1", minutes: "30" });
    expect(splitDuration(1.5, "hours")).toEqual({ hours: "1", minutes: "30" });
    expect(splitDuration(null, "minutes")).toEqual({ hours: "", minutes: "" });
    expect([fromMinutes(90, "minutes"), fromMinutes(90, "seconds"), fromMinutes(90, "hours"), fromMinutes(20, "hours")]).toEqual([90, 5400, 1.5, 0.333333]);
    expect(toMinutes("", "iso")).toBeNull();
  });

  it("orders options as a tree, whatever order they arrive in", () => {
    const options: Option[] = [
      { value: "cash", label: "Cash", parent: "current" },
      { value: "assets", label: "Assets" },
      { value: "current", label: "Current assets", parent: "assets" },
      { value: "lost", label: "Lost", parent: "nowhere" },
      { value: "liabilities", label: "Liabilities" },
    ];
    expect(orderTree(options).map((option) => `${"-".repeat(option.depth)}${option.value}`)).toEqual(["assets", "-current", "--cash", "lost", "liabilities"]);
    expect(orderTree(options).find((option) => option.value === "cash")?.path).toEqual(["Assets", "Current assets", "Cash"]);
    expect(orderTree(options).map((option) => option.hasChildren)).toEqual([true, true, false, false, false]);
    // A loop in the data hides nothing.
    const loop: Option[] = [
      { value: "a", label: "A", parent: "b" },
      { value: "b", label: "B", parent: "a" },
    ];
    expect(orderTree(loop).map((option) => option.value).sort()).toEqual(["a", "b"]);
  });

  it("turns text into a slug", () => {
    expect(slugify("My First  Post!")).toBe("my-first-post");
    expect(slugify("my-first-")).toBe("my-first-");
    expect(slugify("my-first-", true)).toBe("my-first");
    expect(slugify("  --Hello_World")).toBe("hello-world");
    expect(slugify("سلام دنیا ۱۲")).toBe("سلام-دنیا-12");
  });

  it("maps a list of references to IDs, and a fraction to a percentage", () => {
    expect(applyToForm([{ kind: "nestedIds", field: "roleIds", from: "roles", idKey: "id" }], { roles: [{ id: 3, name: "Admin" }, { id: 5 }] })).toEqual({ roleIds: [3, 5] });
    expect(applyToForm([{ kind: "nestedIds", field: "roleIds", from: "roles" }], {})).toEqual({ roleIds: [] });
    const scale = [{ kind: "scale", field: "share", by: 100 }];
    expect(applyToForm([{ kind: "copy", field: "share" }, ...scale], { share: 0.07 })).toEqual({ share: 7 });
    expect(applyToWrite(scale, { share: 7 })).toEqual({ share: 0.07 });
    expect(applyToWrite(scale, { share: null })).toEqual({ share: null });
  });

  it("checks a map by its values", () => {
    const labels = fieldToZod({ type: "object", required: true, additional: { type: "integer", required: true } });
    expect(labels.safeParse({ a: 1, b: 2 }).success).toBe(true);
    expect(labels.safeParse({ a: "one" }).success).toBe(false);
    expect(labels.safeParse({}).success).toBe(true);
  });
});

// ---------------------------------------------------------------- lists of choices

describe("inputs for several choices", () => {
  const sizes = ["s", "m", "l", "xl"].map((value) => ({ value, label: label(value.toUpperCase()) }));
  const sizeField = listOf({ type: "enum", required: true, values: ["s", "m", "l", "xl"] }, { required: true, minItems: 1, maxItems: 2 });

  it("multi-select: chips above a dropdown that only offers what is left", async () => {
    const { user, send } = mount(formOf({ sizes: sizeField }, [view("sizes", "multi-select", { choices: sizes })]));
    const select = getControl("sizes") as HTMLSelectElement;
    const offered = () => [...select.options].map((option) => option.value).filter(Boolean).sort();
    await waitFor(() => expect(offered()).toEqual(["l", "m", "s", "xl"]));

    await user.selectOptions(select, "m");
    await waitFor(() => expect(chips("sizes")).toEqual(["m"]));
    // The dropdown is ready for the next one, and no longer offers what was taken.
    expect(select.value).toBe("");
    await waitFor(() => expect(offered()).toEqual(["l", "s", "xl"]));

    await user.selectOptions(select, "xl");
    await waitFor(() => expect(chips("sizes")).toEqual(["m", "xl"]));
    // Two is the most this field takes.
    expect(select.disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Remove M" }));
    expect(chips("sizes")).toEqual(["xl"]);
    expect(select.disabled).toBe(false);
    expect(await send()).toEqual({ sizes: ["xl"] });
  });

  it("multi-select: sends numbers for a list of numeric IDs, with labels from the data source", async () => {
    const roles = async () => [
      { value: "3", label: "Admin" },
      { value: "5", label: "Editor" },
    ];
    const form = formOf({ roleIds: listOf({ type: "integer", required: true }) }, [view("roleIds", "multi-select", { dataSource: "roles.options" })]);
    const { user, send } = mount(form, { dataSources: { "roles.options": roles } });
    await fillForm(user, { roleIds: [5, 3] });
    expect(within(widgetOf("roleIds")).getByText("Editor")).toBeTruthy();
    expect(await send()).toEqual({ roleIds: [5, 3] });
  });

  it("checkbox-group: sends the ticked choices in the order they are listed", async () => {
    const { user, send, onSubmit } = mount(formOf({ sizes: sizeField }, [view("sizes", "checkbox-group", { choices: sizes })]));
    await submitForm(user);
    await waitFor(() => expect(invalidFields()).toEqual(["sizes"]));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText("L"));
    await user.click(screen.getByLabelText("S"));
    // At the most it takes, the rest cannot be ticked; what is ticked can still be taken back.
    expect((screen.getByLabelText("M") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("L") as HTMLInputElement).disabled).toBe(false);
    expect(await send()).toEqual({ sizes: ["s", "l"] });
  });

  it("tags: Enter, a comma or leaving the box adds a value; Backspace takes the last one out", async () => {
    const { user, send } = mount(formOf({ keywords: listOf(text, { maxItems: 4 }) }, [view("keywords", "tags")]));
    const box = getControl("keywords") as HTMLInputElement;
    await user.type(box, "alpha{Enter}");
    await user.type(box, "beta,");
    expect(chips("keywords")).toEqual(["alpha", "beta"]);
    expect(box.value).toBe("");
    // The same value twice is one value.
    await user.type(box, "alpha{Enter}");
    expect(chips("keywords")).toEqual(["alpha", "beta"]);
    await user.type(box, "{Backspace}");
    expect(chips("keywords")).toEqual(["alpha"]);
    // Typed and not confirmed still counts once the box is left.
    await user.type(box, "gamma");
    await user.tab();
    expect(chips("keywords")).toEqual(["alpha", "gamma"]);
    // A pasted list is split.
    await user.click(box);
    await user.paste("delta, epsilon, zeta");
    expect(chips("keywords")).toEqual(["alpha", "gamma", "delta", "epsilon"]);
    // What did not fit stays in the box instead of vanishing.
    expect(box.value).toBe("zeta");
    expect(box.disabled).toBe(true);
    expect((await send()).keywords).toEqual(["alpha", "gamma", "delta", "epsilon"]);
  });

  it("tags: a list of numbers takes numbers only", async () => {
    const { user, send } = mount(formOf({ codes: listOf({ type: "integer", required: true }) }, [view("codes", "tags")]));
    const box = getControl("codes") as HTMLInputElement;
    await user.type(box, "12{Enter}");
    await user.type(box, "abc{Enter}");
    expect(chips("codes")).toEqual(["12"]);
    expect(box.value).toBe("abc");
    await user.clear(box);
    await user.type(box, "۷{Enter}");
    expect(await send()).toEqual({ codes: [12, 7] });
  });

  it("transfer-list: a click moves an item across, in the order it was chosen", async () => {
    const { user, send } = mount(formOf({ sizes: listOf({ type: "enum", required: true, values: ["s", "m", "l", "xl"] }, { maxItems: 3 }) }, [view("sizes", "transfer-list", { choices: sizes })]));
    const side = (name: string) => [...widgetOf("sizes").querySelectorAll<HTMLElement>(`[data-ftg-side="${name}"] [data-ftg-item]`)].map((item) => item.dataset.ftgItem);
    expect(side("available")).toEqual(["s", "m", "l", "xl"]);
    expect(within(widgetOf("sizes")).getByText("Available (4)")).toBeTruthy();

    await user.click(within(widgetOf("sizes")).getByRole("button", { name: "L" }));
    await user.click(within(widgetOf("sizes")).getByRole("button", { name: "S" }));
    expect(side("chosen")).toEqual(["l", "s"]);
    expect(side("available")).toEqual(["m", "xl"]);
    await user.click(within(widgetOf("sizes")).getByRole("button", { name: "L" }));
    expect(side("chosen")).toEqual(["s"]);

    // "Add all" stops at what the field takes.
    await user.click(screen.getByRole("button", { name: "Add all" }));
    expect(side("chosen")).toEqual(["s", "m", "l"]);
    expect(side("available")).toEqual(["xl"]);
    expect((within(widgetOf("sizes")).getByRole("button", { name: "XL" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await send()).toEqual({ sizes: ["s", "m", "l"] });

    await user.click(screen.getByRole("button", { name: "Remove all" }));
    expect(side("chosen")).toEqual([]);
  });
});

// ---------------------------------------------------------------- one choice

describe("inputs for one choice", () => {
  it("segmented: a row of buttons that works like radio buttons", async () => {
    const choices = ["draft", "sent", "paid"].map((value) => ({ value, label: label(value) }));
    const { user, send } = mount(formOf({ status: { type: "enum", required: true, values: ["draft", "sent", "paid"] } }, [view("status", "segmented", { choices })]));
    const group = getControl("status");
    expect(group.getAttribute("role")).toBe("radiogroup");
    await user.click(within(group).getByRole("radio", { name: "sent" }));
    expect(within(group).getByRole("radio", { name: "sent" }).getAttribute("aria-checked")).toBe("true");
    expect(within(group).getByRole("radio", { name: "draft" }).getAttribute("aria-checked")).toBe("false");
    await fillForm(user, { status: "paid" });
    expect(await send()).toEqual({ status: "paid" });
  });

  it("tree-select: items indented under their parent, and headings that cannot be chosen", async () => {
    const accounts = async (): Promise<Option[]> => [
      { value: "11", label: "Cash", parent: "10" },
      { value: "1", label: "Assets" },
      { value: "10", label: "Current assets", parent: "1" },
      { value: "2", label: "Liabilities" },
    ];
    const form = formOf({ accountId: { type: "integer", required: true } }, [view("accountId", "tree-select", { dataSource: "accounts.options", options: { leavesOnly: true } })]);
    const { user, send } = mount(form, { dataSources: { "accounts.options": accounts } });
    const select = getControl("accountId") as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(5));
    const shown = [...select.options].slice(1).map((option) => ({ text: option.textContent?.replace(/ /g, "."), disabled: option.disabled }));
    expect(shown).toEqual([
      { text: "Assets", disabled: true },
      { text: "....Current assets", disabled: true },
      { text: "........Cash", disabled: false },
      { text: "Liabilities", disabled: false },
    ]);
    await user.selectOptions(select, "11");
    expect(await send()).toEqual({ accountId: 11 });
  });

  it("rating: stars up to the field's maximum; the same star again clears it", async () => {
    const { user, send } = mount(formOf({ rating: { type: "integer", required: false, minimum: 1, maximum: 4 } }, [view("rating", "rating")]));
    const stars = () => within(getControl("rating")).getAllByRole("radio");
    expect(stars()).toHaveLength(4);
    await user.click(screen.getByRole("radio", { name: "3 of 4" }));
    expect(stars().map((star) => star.textContent)).toEqual(["★", "★", "★", "☆"]);
    await user.click(screen.getByRole("radio", { name: "3 of 4" }));
    expect(stars().map((star) => star.textContent)).toEqual(["☆", "☆", "☆", "☆"]);
    await user.click(screen.getByRole("radio", { name: "2 of 4" }));
    expect(await send()).toEqual({ rating: 2 });
  });

  it("a field that depends on another lets go of a choice the new list does not offer", async () => {
    const cities: Record<string, Option[]> = {
      ir: [
        { value: "teh", label: "Tehran" },
        { value: "shz", label: "Shiraz" },
      ],
      de: [{ value: "ber", label: "Berlin" }],
    };
    const loads: string[] = [];
    const dataSources = {
      "country.options": async () => [
        { value: "ir", label: "Iran" },
        { value: "de", label: "Germany" },
      ],
      "city.options": async ({ values }: { values: Record<string, unknown> }) => {
        loads.push(String(values.country));
        return cities[String(values.country)] ?? [];
      },
    };
    const form = formOf({ country: { ...text, required: true }, city: { ...text, required: true } }, [view("country", "select", { dataSource: "country.options" }), view("city", "select", { dataSource: "city.options", dependsOn: ["country"] })]);
    const { user, onSubmit, send } = mount(form, { dataSources });
    await fillForm(user, { country: "ir", city: "shz" });
    expect((getControl("city") as HTMLSelectElement).value).toBe("shz");

    // Another country: its cities are loaded, and Shiraz is not one of them.
    await fillForm(user, { country: "de" });
    await waitFor(() => expect((getControl("city") as HTMLSelectElement).value).toBe(""));
    expect(loads).toEqual(["", "ir", "de"]);
    await submitForm(user);
    await waitFor(() => expect(invalidFields()).toEqual(["city"]));
    expect(onSubmit).not.toHaveBeenCalled();

    await fillForm(user, { city: "ber" });
    expect(await send()).toEqual({ country: "de", city: "ber" });
  });

  it("a field that depends on another keeps its value when a record is loaded", async () => {
    const dataSources = {
      "city.options": async ({ values }: { values: Record<string, unknown> }) => (values.country === "ir" ? [{ value: "shz", label: "Shiraz" }] : []),
    };
    const form = formOf({ country: text, city: text }, [view("country", "text"), view("city", "select", { dataSource: "city.options", dependsOn: ["country"] })], { toForm: [{ kind: "copy", field: "country" }, { kind: "copy", field: "city" }] });
    const { send } = mount(form, { dataSources }, { initial: { country: "ir", city: "shz" } });
    await waitFor(() => expect((getControl("city") as HTMLSelectElement).value).toBe("shz"));
    expect(await send()).toEqual({ country: "ir", city: "shz" });
  });
});

// ---------------------------------------------------------------- numbers, time and text

describe("inputs for numbers, time and text", () => {
  it("percent: a fraction field is typed as a percentage", async () => {
    const share: FieldDef = { type: "number", required: true, minimum: 0, maximum: 1 };
    const scale = { kind: "scale", field: "share", by: 100 };
    const form = formOf({ share }, [view("share", "percent")], { kind: "update", method: "PUT", toForm: [{ kind: "copy", field: "share" }, scale], toWrite: [scale] });
    const { user, onSubmit, send } = mount(form, {}, { initial: { share: 0.15 } });
    const box = getControl("share") as HTMLInputElement;
    await waitFor(() => expect(box.value).toBe("15"));
    expect(widgetOf("share").textContent).toContain("%");
    await user.clear(box);
    await user.type(box, "150");
    await submitForm(user);
    // 150% is more than the whole.
    await waitFor(() => expect(invalidFields()).toEqual(["share"]));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.clear(box);
    await user.type(box, "7.5");
    expect(await send()).toEqual({ share: 0.075 });
  });

  it("slider: empty until it is moved, then the number it shows", async () => {
    const { user, send } = mount(formOf({ volume: { type: "integer", required: false, minimum: 0, maximum: 10 } }, [view("volume", "slider")]));
    const handle = getControl("volume") as HTMLInputElement;
    expect([handle.min, handle.max, handle.step]).toEqual(["0", "10", "1"]);
    expect(widgetOf("volume").querySelector("[data-ftg-slider-value]")?.textContent).toBe("—");
    fireEvent.change(handle, { target: { value: "7" } });
    expect(widgetOf("volume").querySelector("[data-ftg-slider-value]")?.textContent).toBe("7");
    await fillForm(user, { volume: 4 });
    expect(await send()).toEqual({ volume: 4 });
  });

  it("slider: a click on the resting handle takes the lowest value", async () => {
    const { user, send } = mount(formOf({ volume: { type: "integer", required: true, minimum: 0, maximum: 10 } }, [view("volume", "slider")]));
    // The handle already rests at 0, so moving it there changes nothing: the click is what chooses it.
    await user.click(getControl("volume"));
    expect(widgetOf("volume").querySelector("[data-ftg-slider-value]")?.textContent).toBe("0");
    expect(await send()).toEqual({ volume: 0 });
  });

  it("slider: the test helper can set the lowest value too", async () => {
    const { user, send } = mount(formOf({ volume: { type: "integer", required: true, minimum: 0, maximum: 10 } }, [view("volume", "slider")]));
    await fillForm(user, { volume: 0 });
    expect(await send()).toEqual({ volume: 0 });
  });

  it("stepper: steps within the field's limits, and still takes a typed number", async () => {
    const { user, send } = mount(formOf({ guests: { type: "integer", required: false, minimum: 1, maximum: 3 } }, [view("guests", "stepper")]));
    const box = getControl("guests") as HTMLInputElement;
    const plus = screen.getByRole("button", { name: "Increase" }) as HTMLButtonElement;
    const minus = screen.getByRole("button", { name: "Decrease" }) as HTMLButtonElement;
    // From nothing, the first step lands on the lowest value allowed.
    await user.click(plus);
    expect(box.value).toBe("1");
    expect(minus.disabled).toBe(true);
    await user.click(plus);
    await user.click(plus);
    expect(box.value).toBe("3");
    expect(plus.disabled).toBe(true);
    await user.click(minus);
    expect(box.value).toBe("2");
    await user.clear(box);
    await user.type(box, "3");
    expect(await send()).toEqual({ guests: 3 });
  });

  it("duration: hours and minutes, kept the way the field keeps them", async () => {
    const fields: Fields = { lead: { type: "string", required: false, format: "duration" }, run: { type: "integer", required: false }, rest: { type: "integer", required: false }, shift: { type: "number", required: false } };
    const views = [view("lead", "duration"), view("run", "duration", { options: { unit: "minutes" } }), view("rest", "duration", { options: { unit: "seconds" } }), view("shift", "duration", { options: { unit: "hours" } })];
    const { user, send } = mount(formOf(fields, views));
    await fillForm(user, { lead: "PT2H15M", run: 95, shift: 1.5 });
    expect((getControl("run") as HTMLInputElement).value).toBe("1");
    expect((document.getElementById(`${getControl("run").id}--minutes`) as HTMLInputElement).value).toBe("35");
    // Minutes alone are enough, and letters are not taken.
    await user.type(document.getElementById(`${getControl("rest").id}--minutes`) as HTMLElement, "1x0");
    expect(await send()).toEqual({ lead: "PT2H15M", run: 95, rest: 600, shift: 1.5 });
  });

  it("duration: shows a loaded value, and an untouched one is sent back as it came", async () => {
    const form = formOf({ lead: { type: "string", required: true, format: "duration" } }, [view("lead", "duration")], { toForm: [{ kind: "copy", field: "lead" }] });
    const { send } = mount(form, {}, { initial: { lead: "P1DT30M" } });
    await waitFor(() => expect((getControl("lead") as HTMLInputElement).value).toBe("24"));
    expect(await send()).toEqual({ lead: "P1DT30M" });
  });

  it("month: a month and a year make YYYY-MM; half of it is nothing", async () => {
    const { user, onSubmit, send } = mount(formOf({ period: { type: "string", required: true, format: "month" } }, [view("period", "month")]));
    const month = getControl("period") as HTMLSelectElement;
    await waitFor(() => expect(month.options).toHaveLength(13));
    expect(month.options[3]?.textContent).toBe("March");
    await user.selectOptions(month, "03");
    await submitForm(user);
    await waitFor(() => expect(invalidFields()).toEqual(["period"]));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Year"), "۲۰۲۶");
    expect(await send()).toEqual({ period: "2026-03" });
  });

  it("masked: typed into the pattern, sent without it unless asked", async () => {
    const fields: Fields = { card: { ...text, required: true, minLength: 16, maxLength: 16 }, plate: text };
    const views = [view("card", "masked", { options: { mask: "####-####-####-####" } }), view("plate", "masked", { options: { mask: "AA-###", send: "masked" } })];
    const { user, onSubmit, send } = mount(formOf(fields, views));
    const card = getControl("card") as HTMLInputElement;
    expect(card.placeholder).toBe("____-____-____-____");
    await user.type(card, "1234x5678");
    expect(card.value).toBe("1234-5678");
    await submitForm(user);
    // Eight digits are not a card number: the Model checks what is sent, not what is shown.
    await waitFor(() => expect(invalidFields()).toEqual(["card"]));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(card, "90123456789");
    expect(card.value).toBe("1234-5678-9012-3456");
    await user.type(getControl("plate"), "ab123");
    expect((getControl("plate") as HTMLInputElement).value).toBe("ab-123");
    expect(await send()).toEqual({ card: "1234567890123456", plate: "ab-123" });
  });

  it("masked: a character typed in the middle stays where it was typed", async () => {
    const { user } = mount(formOf({ code: text }, [view("code", "masked", { options: { mask: "###-###" } })]));
    const box = getControl("code") as HTMLInputElement;
    await user.type(box, "12456");
    expect(box.value).toBe("124-56");
    box.setSelectionRange(2, 2);
    await user.keyboard("3");
    expect(box.value).toBe("123-456");
    expect(box.selectionStart).toBe(3);
  });

  it("otp: one character per box, moving on as it is typed", async () => {
    const { user, send } = mount(formOf({ code: { ...text, required: true, minLength: 4, maxLength: 4 } }, [view("code", "otp")]));
    const boxes = () => [...widgetOf("code").querySelectorAll<HTMLInputElement>("input")];
    expect(boxes()).toHaveLength(4);
    await user.type(boxes()[0] as HTMLElement, "1a23");
    // Letters are not taken; each digit went to the next box.
    expect(boxes().map((box) => box.value)).toEqual(["1", "2", "3", ""]);
    expect(document.activeElement).toBe(boxes()[3]);
    // Backspace in an empty box goes back and takes the one before.
    await user.keyboard("{Backspace}");
    expect(boxes().map((box) => box.value)).toEqual(["1", "2", "", ""]);
    expect(document.activeElement).toBe(boxes()[2]);
    // A pasted code fills the boxes from where it lands.
    await user.click(boxes()[0] as HTMLElement);
    await user.paste("9 8 7 6");
    expect(boxes().map((box) => box.value)).toEqual(["9", "8", "7", "6"]);
    expect(await send()).toEqual({ code: "9876" });
  });

  it("color, url and slug: plain boxes that keep their value in shape", async () => {
    const fields: Fields = { color: text, site: { ...text, format: "uri" }, slug: text };
    const { user, send } = mount(formOf(fields, [view("color", "color"), view("site", "url"), view("slug", "slug")]));
    const picker = screen.getByLabelText("Pick a colour") as HTMLInputElement;
    fireEvent.change(picker, { target: { value: "#ff8800" } });
    expect((getControl("color") as HTMLInputElement).value).toBe("#ff8800");
    await user.clear(getControl("color"));
    await user.type(getControl("color"), "#3366CC");
    expect(picker.value).toBe("#3366cc");
    expect((getControl("site") as HTMLInputElement).type).toBe("url");
    await user.type(getControl("site"), "https://example.com/a");
    await user.type(getControl("slug"), "My First Post ");
    expect((getControl("slug") as HTMLInputElement).value).toBe("my-first-post-");
    await user.tab();
    expect((getControl("slug") as HTMLInputElement).value).toBe("my-first-post");
    expect(await send()).toEqual({ color: "#3366CC", site: "https://example.com/a", slug: "my-first-post" });
  });
});

// ---------------------------------------------------------------- structured values

describe("inputs for structured values", () => {
  it("key-value: rows of a name and a value make an object", async () => {
    const { user, send } = mount(formOf({ labels: { type: "object", required: true, additional: text } }, [view("labels", "key-value")]));
    expect(within(widgetOf("labels")).getByText("No rows yet")).toBeTruthy();
    await fillForm(user, { labels: { team: "core", tier: "gold" } });
    // A row with no name yet is on screen and is not part of the value.
    await user.click(screen.getByRole("button", { name: "Add row" }));
    await user.type(screen.getByLabelText("Value, row 3"), "orphan");
    expect(await send()).toEqual({ labels: { team: "core", tier: "gold" } });

    await user.click(screen.getByRole("button", { name: "Remove row 1" }));
    await user.type(screen.getByLabelText("Name, row 2"), "note");
    expect(await send()).toEqual({ labels: { tier: "gold", note: "orphan" } });
  });

  it("key-value: shows a loaded object, and checks its values by the kind the API takes", async () => {
    const form = formOf({ limits: { type: "object", required: true, additional: { type: "integer", required: true } } }, [view("limits", "key-value")], { toForm: [{ kind: "copy", field: "limits" }] });
    const { user, onSubmit, send } = mount(form, {}, { initial: { limits: { daily: 5 } } });
    await waitFor(() => expect((screen.getByLabelText("Name, row 1") as HTMLInputElement).value).toBe("daily"));
    expect((screen.getByLabelText("Value, row 1") as HTMLInputElement).value).toBe("5");
    await user.clear(screen.getByLabelText("Value, row 1"));
    await user.type(screen.getByLabelText("Value, row 1"), "many");
    await submitForm(user);
    await waitFor(() => expect(invalidFields()).toEqual(["limits"]));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Value, row 1"));
    await user.type(screen.getByLabelText("Value, row 1"), "12");
    expect(await send()).toEqual({ limits: { daily: 12 } });
  });

  it("repeater: the items of a list as cards, with errors on the field they belong to", async () => {
    const contact: Fields = { name: { ...text, required: true }, role: { type: "enum", required: true, values: ["host", "guest"] }, notes: text };
    const columns = [view("name", "text"), view("role", "select"), view("notes", "textarea")];
    const form = formOf({ contacts: listOf({ type: "object", required: true, fields: contact }, { required: true, minItems: 1, maxItems: 2 }) }, [view("contacts", "repeater", { columns })], {
      toWrite: [{ kind: "items", field: "contacts", steps: [{ kind: "emptyToNull", field: "name", required: true }, { kind: "emptyToNull", field: "role", required: true }, { kind: "emptyToNull", field: "notes" }] }],
    });
    const { user, onSubmit, send } = mount(form);
    expect(within(widgetOf("contacts")).getByText("Nothing added yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add item" }));
    await user.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getAllByRole("group").map((card) => card.getAttribute("aria-label"))).toEqual(["Item 1", "Item 2"]);
    // Two is the most; one is the least.
    expect((screen.getByRole("button", { name: "Add item" }) as HTMLButtonElement).disabled).toBe(true);

    const card = (index: number) => document.querySelector(`[data-ftg-line="${index}"]`) as HTMLElement;
    await user.type(within(card(0)).getByLabelText(/^name/), "Sara");
    await user.selectOptions(within(card(0)).getByLabelText(/^role/), "host");
    await submitForm(user);
    // The second card is missing what is required: the errors sit on its own fields.
    await waitFor(() => expect(within(card(1)).getAllByRole("alert")).toHaveLength(2));
    expect(within(card(0)).queryAllByRole("alert")).toHaveLength(0);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove item 2" }));
    expect((screen.getByRole("button", { name: "Remove item 1" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await send()).toEqual({ contacts: [{ name: "Sara", role: "host" }] });
  });

  it("repeater: is filled by the test helper the same way a grid of lines is", async () => {
    const contact: Fields = { name: { ...text, required: true }, tags: listOf(text) };
    const form = formOf({ contacts: listOf({ type: "object", required: true, fields: contact }) }, [view("contacts", "repeater", { columns: [view("name", "text"), view("tags", "tags")] })]);
    const { user, send } = mount(form);
    await fillForm(user, { contacts: [{ name: "Sara", tags: ["a", "b"] }, { name: "Omid" }] });
    expect(await send()).toEqual({ contacts: [{ name: "Sara", tags: ["a", "b"] }, { name: "Omid", tags: [] }] });
  });
});

// ---------------------------------------------------------------- compatibility

describe("a project's own widget with the name of a later built-in", () => {
  it("keeps drawing its fields, with none of the built-in's behaviour applied", async () => {
    // Before ftg had "tags", this project wrote its own: a comma-separated text on a text field.
    const OwnTags = (props: WidgetProps) => <input id={props.id} data-testid="own-tags" value={String(props.value)} onChange={(event) => props.onChange(event.target.value)} />;
    const form = formOf({ keywords: { ...text, required: true } }, [view("keywords", "tags")]);
    const { user, send } = mount(form, { widgets: { tags: OwnTags } });
    // The field starts as the empty text the project's widget expects, not as the built-in's empty list.
    expect((screen.getByTestId("own-tags") as HTMLInputElement).value).toBe("");
    expect(document.querySelector('[data-ftg-widget="tags"]')).toBeNull();
    await user.type(screen.getByTestId("own-tags"), "a,b");
    expect(await send()).toEqual({ keywords: "a,b" });
  });

  it("does not apply to the first built-ins, which a project could never replace", () => {
    const OwnText = () => <span data-testid="own-text" />;
    mount(formOf({ title: text }, [view("title", "text")]), { widgets: { text: OwnText } });
    expect(screen.queryByTestId("own-text")).toBeNull();
    expect(getControl("title").tagName).toBe("INPUT");

    const seen = metasFor(["tags", "text", "acme"]);
    expect(seen.tags).toBeUndefined();
    expect(seen.text?.name).toBe("text");
    expect(seen.rating?.name).toBe("rating");
    expect(metasFor().tags?.name).toBe("tags");
  });
});
