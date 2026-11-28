// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fieldToZod, widgetMetaByName, widgetMetas, type WidgetProps } from "../src/core";
import { FtgProvider } from "../src/form";
import { buildStory, printCode } from "../src/gallery/build";
import { FtgGallery, galleryGroups, galleryStories, galleryWidgets, type GalleryStory } from "../src/gallery";
import { testUi } from "../src/testing";

afterEach(cleanup);

const card = (widget: string) => document.querySelector(`[data-ftg-gallery-card="${widget}"]`) as HTMLElement;
const story = (id: string) => document.querySelector(`[data-ftg-story="${id}"]`) as HTMLElement;
const sends = (id: string) => JSON.parse(story(id).querySelector("[data-ftg-story-sends]")?.textContent ?? "null") as Record<string, unknown>;
const toggle = (name: string) => screen.getByRole("switch", { name });

function mount(props: Parameters<typeof FtgGallery>[0] = {}, provider: Partial<Parameters<typeof FtgProvider>[0]> = {}) {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <FtgProvider ui={testUi} {...provider}>
      <FtgGallery {...props} />
    </FtgProvider>,
  );
  return { user: userEvent.setup(), errors };
}

describe("the examples", () => {
  it("cover every built-in input type, so a new one cannot be left off the page", () => {
    const placed = Object.keys(galleryWidgets).sort();
    expect(placed, "give the new widget a group and a `picked` line in src/gallery/stories.ts").toEqual(widgetMetas.map((meta) => meta.name).sort());
    for (const meta of widgetMetas) expect(galleryStories.some((entry) => entry.widget === meta.name), `an example for ${meta.name}`).toBe(true);
    const groups = new Set(galleryGroups.map((group) => group.id));
    for (const [name, placed] of Object.entries(galleryWidgets)) expect(groups.has(placed.group), `group of ${name}`).toBe(true);
  });

  it("are plain data with ids of their own, on fields the widget can hold, with the options it needs", () => {
    expect(JSON.parse(JSON.stringify(galleryStories))).toEqual(galleryStories);
    const ids = galleryStories.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of galleryStories) {
      expect(entry.id === entry.widget || entry.id.startsWith(`${entry.widget}/`), entry.id).toBe(true);
      for (const part of entry.fields) {
        const meta = widgetMetaByName[part.widget ?? entry.widget];
        expect(meta, `${entry.id}: widget of ${part.name}`).toBeDefined();
        if (meta?.types) expect(meta.types, `${entry.id}: ${part.name} is a ${part.field.type}`).toContain(part.field.type);
        for (const key of meta?.requires ?? []) expect(part.view?.options?.[key], `${entry.id}: options.${key}`).toBeDefined();
      }
    }
  });

  it("start from samples that are valid, mapped the way a generated form maps a record", () => {
    for (const entry of galleryStories) {
      const built = buildStory(entry, widgetMetaByName);
      for (const part of entry.fields) {
        if (part.sample === undefined || part.sample === "" || part.field.relation) continue;
        const parsed = fieldToZod(part.field).safeParse(part.sample);
        expect(parsed.success, `${entry.id}: the sample of ${part.name} is not a valid ${part.field.type}`).toBe(true);
      }
      expect(built.operation.toWrite.length).toBeGreaterThanOrEqual(entry.fields.filter((part) => part.field.type !== "boolean").length);
    }
    const select = buildStory(galleryStories.find((entry) => entry.id === "select/data-source") as GalleryStory, widgetMetaByName);
    expect(select.record).toEqual({ supplier: { id: "s-2", name: "Pars Steel" } });
    expect(select.operation.toForm[0]).toEqual({ kind: "nestedId", field: "supplierId", from: "supplier", idKey: "id" });
    expect(select.views[0]?.dataSource).toBe("ftg.gallery.select/data-source.supplierId");
  });

  it("print schema code the way the generator writes it", () => {
    expect(printCode({ name: "accessCode", widget: "masked", options: { mask: "AAAA-####" } })).toBe('{ name: "accessCode", widget: "masked", options: { mask: "AAAA-####" } }');
    expect(printCode({ "tree-select": [1, 2], empty: {}, none: [], skip: undefined })).toBe('{ "tree-select": [1, 2], empty: {}, none: [] }');
    const long = printCode({ name: "currency", widget: "select", label: { key: "example.field.currency", default: "Currency" }, choices: [{ value: "USD", label: { key: "example.enum.currency.USD", default: "US dollar" } }] });
    expect(long.split("\n")[0]).toBe("{");
    expect(long).toContain('\n  name: "currency",\n');
    expect(long.trimEnd().endsWith("}")).toBe(true);
  });
});

describe("<FtgGallery>", () => {
  it("draws every input type with its examples and logs no error", async () => {
    const { errors } = mount();
    await waitFor(() => expect(document.querySelectorAll("[data-ftg-gallery-card]").length).toBe(widgetMetas.length));
    expect(document.querySelectorAll("[data-ftg-story]").length).toBe(galleryStories.length);
    expect(screen.getByText(`${widgetMetas.length} input types.`, { exact: false })).toBeTruthy();
    // No card for the project when it registered nothing.
    expect(document.querySelector('[data-ftg-gallery-group="project"]')).toBeNull();
    for (const group of galleryGroups) expect(document.querySelector(`[data-ftg-gallery-group="${group.id}"]`), group.id).not.toBeNull();
    // Each card says what the widget is and when the generator picks it.
    expect(within(card("masked")).getByText(/^By name: set/)).toBeTruthy();
    expect(within(card("masked")).getByText("since 0.9.0")).toBeTruthy();
    expect(within(card("hidden")).getByText("Nothing is drawn for this input.")).toBeTruthy();
    // Choices arrive from the examples' own data sources.
    await waitFor(() => expect(within(story("transfer-list")).getByText("Sara Ahmadi")).toBeTruthy());
    expect(errors).not.toHaveBeenCalled();
  });

  it("shows what each example would send, through the same steps a generated form uses", async () => {
    mount();
    await waitFor(() => expect(sends("percent/fraction")).toEqual({ depositPercent: 0.25 }));
    expect(sends("money")).toEqual({ price: 129900 });
    expect(sends("masked")).toEqual({ accessCode: "ABCD1234" });
    expect(sends("masked/sent-as-shown")).toEqual({ cardNumber: "6037 9912 3456 7890" });
    expect(sends("select/data-source")).toEqual({ supplierId: "s-2" });
    expect(sends("multi-select/ids")).toEqual({ roleIds: [1, 3] });
    expect(sends("jalali-date")).toEqual({ eventDate: "2027-01-05" });
    expect(sends("duration/minutes")).toEqual({ durationMinutes: 90 });
    expect(sends("key-value")).toEqual({ labels: { team: "platform", tier: "gold" } });
    expect(sends("hidden")).toEqual({ version: 3 });
    // The worked-out column of the grid is shown, not sent.
    expect(sends("line-items")).toEqual({ lines: [{ description: "Design review", quantity: 2, unitPrice: 450 }, { description: "Workshop seat", quantity: 5, unitPrice: 120 }] });
  });

  it("follows typing, and says why a value would not be sent", async () => {
    const { user } = mount();
    const name = within(story("text")).getByLabelText(/Full name/) as HTMLInputElement;
    expect(name.value).toBe("Sara Ahmadi");
    await user.clear(name);
    await user.type(name, "  Omid  ");
    await waitFor(() => expect(sends("text")).toEqual({ fullName: "Omid" }));
    await user.clear(name);
    await waitFor(() => expect(story("text").querySelector("[data-ftg-story-problems]")?.textContent).toContain("fullName:"));
    // Leaving the field shows the message under the input, as in a form.
    await user.tab();
    await waitFor(() => expect(within(story("text")).getByRole("alert")).toBeTruthy());

    const deposit = within(story("percent/fraction")).getByLabelText(/Deposit/) as HTMLInputElement;
    await user.clear(deposit);
    await user.type(deposit, "40");
    await waitFor(() => expect(sends("percent/fraction")).toEqual({ depositPercent: 0.4 }));
  });

  it("lets a choice go when the field it follows changes", async () => {
    const { user } = mount();
    const country = within(story("select/depends")).getByLabelText(/Country/) as HTMLSelectElement;
    await waitFor(() => expect(sends("select/depends")).toEqual({ countryId: "ir", cityId: "syz" }));
    await waitFor(() => expect(within(country).getByText("Germany")).toBeTruthy());
    await user.selectOptions(country, "de");
    await waitFor(() => expect(sends("select/depends").countryId).toBe("de"));
    await waitFor(() => expect(sends("select/depends").cityId).toBe(""));
    await waitFor(() => expect(within(story("select/depends")).getByText("Munich")).toBeTruthy());
  });

  it("starts empty, disabled or with an error when asked to", async () => {
    const { user } = mount();
    await user.click(toggle("Sample values"));
    await waitFor(() => expect((within(story("text")).getByLabelText(/Full name/) as HTMLInputElement).value).toBe(""));
    expect(sends("multi-select/ids")).toEqual({ roleIds: [] });
    expect(sends("switch")).toEqual({ active: false });

    await user.click(toggle("Disabled"));
    expect((within(story("text")).getByLabelText(/Full name/) as HTMLInputElement).disabled).toBe(true);
    expect((within(story("slider")).getByLabelText(/Volume/) as HTMLInputElement).disabled).toBe(true);

    await user.click(toggle("With an error"));
    await waitFor(() => expect(within(story("email")).getByRole("alert").textContent).toContain("Sample error"));
    expect(within(story("email")).getByLabelText(/Email/).getAttribute("aria-invalid")).toBe("true");
    await user.click(toggle("With an error"));
    await waitFor(() => expect(within(story("email")).queryByRole("alert")).toBeNull());
  });

  it("shows the lines to write in a form file, with a data source name a project would use", async () => {
    const { user } = mount();
    const code = story("select/data-source").querySelector("[data-ftg-story-code]") as HTMLDetailsElement;
    expect(code.open).toBe(false);
    await user.click(toggle("Show code"));
    expect(code.open).toBe(true);
    expect(code.textContent).toContain('widget: "select"');
    expect(code.textContent).toContain('dataSource: "supplier.options"');
    expect(code.textContent).not.toContain("ftg.gallery");
    expect(code.textContent).toContain('relation: { readField: "supplier", idKey: "id", labelKey: "name" }');
    expect(story("masked").querySelector("[data-ftg-story-code]")?.textContent).toContain('options: { mask: "AAAA-####" }');
  });

  it("finds input types by name, by what they are for and by group", async () => {
    const { user } = mount();
    const search = screen.getByRole("searchbox", { name: "Search input types" });
    const names = () => [...document.querySelectorAll<HTMLElement>("[data-ftg-gallery-card]")].map((entry) => entry.dataset.ftgGalleryCard);
    await user.type(search, "persian calendar");
    await waitFor(() => expect(names()).toEqual(["jalali-date"]));
    expect(screen.getByText(`1 of ${widgetMetas.length} input types.`, { exact: false })).toBeTruthy();
    await user.clear(search);
    await user.type(search, "several choices");
    await waitFor(() => expect(names()).toEqual(["checkbox-group", "multi-select", "tags", "transfer-list"]));
    await user.clear(search);
    await user.type(search, "nothing-like-this");
    await waitFor(() => expect(screen.getByText(/No input type matches/)).toBeTruthy());
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() => expect(names()).toHaveLength(widgetMetas.length));
  });

  it("shows the project's own widgets first, with the examples it was given", async () => {
    const NationalId = (props: WidgetProps) => <input id={props.id} data-national-id value={String(props.value ?? "")} disabled={props.disabled} onChange={(event) => props.onChange(event.target.value.replace(/\D/g, ""))} />;
    const Tags = (props: WidgetProps) => <input id={props.id} data-own-tags value={String(props.value ?? "")} onChange={(event) => props.onChange(event.target.value)} />;
    const stories: GalleryStory[] = [{ id: "national-id", widget: "national-id", note: "Digits only.", fields: [{ name: "nationalId", label: "National ID", field: { type: "string", required: true, maxLength: 10 }, sample: "0012345678" }] }];
    const { user } = mount({ stories }, { widgets: { "national-id": NationalId, tags: Tags } });

    const group = document.querySelector('[data-ftg-gallery-group="project"]') as HTMLElement;
    await waitFor(() => expect([...group.querySelectorAll<HTMLElement>("[data-ftg-gallery-card]")].map((entry) => entry.dataset.ftgGalleryCard)).toEqual(["national-id", "tags"]));
    expect(group.compareDocumentPosition(document.querySelector('[data-ftg-gallery-group="text"]') as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The project's `tags` took the place of the built-in one: one card, drawn by the project's component.
    expect(document.querySelectorAll('[data-ftg-gallery-card="tags"]')).toHaveLength(1);
    expect(card("tags").querySelector("[data-own-tags]")).not.toBeNull();
    expect(within(card("tags")).getByText(/No example was given/)).toBeTruthy();
    expect(document.querySelectorAll("[data-ftg-gallery-card]").length).toBe(widgetMetas.length + 1);

    const input = card("national-id").querySelector("[data-national-id]") as HTMLInputElement;
    expect(input.value).toBe("0012345678");
    expect(within(card("national-id")).getByText("Digits only.")).toBeTruthy();
    await user.clear(input);
    await user.type(input, "12a3");
    await waitFor(() => expect(sends("national-id")).toEqual({ nationalId: "123" }));
  });
});
