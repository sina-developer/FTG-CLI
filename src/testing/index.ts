import type { Conventions, FormDef, ValidationErrorConvention } from "../core/types";
import { splitDuration, type DurationKind } from "../widgets/duration/duration";
import { formatJalali, isoToJalali } from "../widgets/jalali-date/jalali";

import { testTableUi } from "./test-table-ui";
import { testUi as formUi } from "./test-ui";
import type { FtgTableUiContract, FtgUiContract } from "../core/ui-contract";

/** The native-element kit: every primitive forms and tables draw with. */
export const testUi: FtgUiContract & FtgTableUiContract = { ...formUi, ...testTableUi };

/** The part of a Testing Library `userEvent` instance the helpers use. */
export type TestUser = {
  click: (element: Element) => Promise<void>;
  clear: (element: Element) => Promise<void>;
  type: (element: Element, text: string) => Promise<void>;
  selectOptions: (element: Element, values: string | string[]) => Promise<void>;
  /** Chooses files in a file input. Present on a user-event user; only needed for forms with files. */
  upload?: (element: HTMLElement, files: File | File[]) => Promise<void>;
};

const defaultConvention: ValidationErrorConvention = {
  status: [400, 422],
  errorsPath: "errors",
  fieldKey: "field",
  messageKey: "message",
  messagePath: "message",
};

async function until<T>(read: () => T | null | undefined, what: string, timeout = 2000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() - started > timeout) throw new Error(`ftg/testing: ${what} did not appear within ${timeout}ms.`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * An API client that sends real HTTP requests with `fetch`, so a mock server (MSW) sees
 * exactly what the form would send to the backend.
 */
export function createTestApi(baseUrl: string, conventions?: Conventions) {
  return {
    conventions,
    request: async ({ method, path, body }: { method: string; path: string; body?: unknown }) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        // Form data (an endpoint that takes files) goes as it is: the browser writes its own content type.
        headers: body === undefined || body instanceof FormData ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      });
      const text = await response.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      return { status: response.status, data };
    },
  };
}

/**
 * The same form with every section on one page. Tests use it so they do not depend on the
 * layout: a wizard or tabbed form is checked the same way as a plain one.
 */
export function flatLayout(form: FormDef): FormDef {
  return { ...form, layout: { ...form.layout, type: "grid", columns: 1 } };
}

/** Resolves once the form is on screen (an edit form first loads its record). */
export function formReady(): Promise<HTMLFormElement> {
  return until(() => document.querySelector<HTMLFormElement>("form[data-ftg-form]"), "the form");
}

/** The wrapper of one field: label, control, help and error. Throws if the form does not show the field. */
export function getField(name: string): HTMLElement {
  const field = document.querySelector<HTMLElement>(`[data-ftg-field="${name}"]`);
  if (!field) throw new Error(`ftg/testing: the form has no visible field "${name}".`);
  return field;
}

/** The control of one field: the input, select or radio group that carries `aria-invalid`. */
export function getControl(name: string): HTMLElement {
  const control = getField(name).querySelector<HTMLElement>(`[id$="-${name}"]`);
  if (!control) throw new Error(`ftg/testing: field "${name}" has no control.`);
  return control;
}

export function isInvalid(name: string): boolean {
  return getControl(name).getAttribute("aria-invalid") === "true";
}

/** The error text shown under a field, or "" when there is none. */
export function fieldError(name: string): string {
  return getField(name).querySelector('[role="alert"]')?.textContent ?? "";
}

/** Names of the fields currently marked invalid, in form order. */
export function invalidFields(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-ftg-field]")]
    .map((field) => field.dataset.ftgField ?? "")
    .filter((name) => name && isInvalid(name));
}

/**
 * Fills fields by name the way a person would: types into inputs, picks options and radios,
 * flips switches. Written for `testUi`, whose controls are native elements.
 */
export async function fillForm(user: TestUser, values: Record<string, unknown>): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    const control = await until(() => document.querySelector<HTMLElement>(`[data-ftg-field="${name}"] [id$="-${name}"]`), `field "${name}"`);
    if (Array.isArray(value) && control.closest("[data-ftg-lines]")) {
      // A grid of lines or a list of cards: add each item, then fill its fields like any other control.
      const grid = control.closest<HTMLElement>("[data-ftg-lines]") ?? control;
      for (const [index, line] of value.entries()) {
        const add = await until(() => grid.querySelector<HTMLButtonElement>("[data-ftg-add-line] button"), `the add button of "${name}"`);
        await user.click(add);
        for (const [key, cellValue] of Object.entries((line ?? {}) as Record<string, unknown>)) {
          const cell = await until(() => document.getElementById(`${control.id}-${index}-${key}`), `cell "${key}" of line ${index + 1} of "${name}"`);
          await fillControl(user, cell, cellValue, `${name}.${index}.${key}`);
        }
      }
      continue;
    }
    await fillControl(user, control, value, name);
  }
}

/** `{` and `[` start key descriptors in user-event; doubling them types the character. */
const typed = (text: string) => text.replace(/[{[]/g, "$&$&");

async function retype(user: TestUser, control: Element, text: string): Promise<void> {
  await user.clear(control);
  if (text !== "") await user.type(control, typed(text));
}

/** Fills a control made of several parts. Returns false for a control that is filled like a plain input. */
async function fillWidget(user: TestUser, control: HTMLElement, value: unknown, name: string): Promise<boolean> {
  const root = control.closest<HTMLElement>("[data-ftg-widget]");
  const kind = root?.dataset.ftgWidget;
  if (!root || !kind) return false;
  // A field inside an object drawn field by field is filled as what it is, not as the object around it.
  if (kind === "group" && root !== control) return false;
  const list = Array.isArray(value) ? value.map(String) : [];
  const part = (selector: string, what: string) => until(() => root.querySelector<HTMLElement>(selector), `${what} of "${name}"`);

  switch (kind) {
    case "multi-select":
      for (const entry of list) {
        if (root.querySelector(`[data-ftg-chip="${entry}"]`)) continue;
        await until(() => [...(control as HTMLSelectElement).options].find((option) => option.value === entry), `option "${entry}" of "${name}"`);
        await user.selectOptions(control, entry);
        await part(`[data-ftg-chip="${entry}"]`, `the chip "${entry}"`);
      }
      return true;
    case "checkbox-group":
      await part("[data-ftg-choice]", "the choices");
      for (const box of root.querySelectorAll<HTMLInputElement>("[data-ftg-choice] input[type=checkbox]")) {
        const wanted = list.includes(box.closest<HTMLElement>("[data-ftg-choice]")?.dataset.ftgChoice ?? "");
        if (box.checked !== wanted) await user.click(box);
      }
      return true;
    case "tags":
      for (const entry of list) await user.type(control, `${typed(entry)}{Enter}`);
      return true;
    case "transfer-list":
      for (const entry of list) {
        if (root.querySelector(`[data-ftg-side="chosen"] [data-ftg-item="${entry}"]`)) continue;
        await user.click(await part(`[data-ftg-side="available"] [data-ftg-item="${entry}"]`, `item "${entry}"`));
      }
      return true;
    case "segmented":
    case "rating": {
      const choice = await part(`[data-ftg-choice="${String(value)}"]`, `choice "${String(value)}"`);
      if (choice.getAttribute("aria-checked") !== "true") await user.click(choice);
      return true;
    }
    case "month": {
      const [year = "", month = ""] = String(value ?? "").split("-");
      await until(() => [...(control as HTMLSelectElement).options].find((option) => option.value === month), `month "${month}" of "${name}"`);
      await user.selectOptions(control, month);
      await retype(user, await part(`[id="${control.id}--year"]`, "the year"), year);
      return true;
    }
    case "duration": {
      // Typed as hours and minutes, whatever the field keeps.
      const parts = splitDuration(value, (root.dataset.ftgUnit ?? "minutes") as DurationKind);
      await retype(user, control, parts.hours);
      await retype(user, await part(`[id="${control.id}--minutes"]`, "the minutes"), parts.minutes);
      return true;
    }
    case "jalali-date": {
      // The field keeps a Gregorian day; a person types it in the Persian calendar.
      const date = isoToJalali(value);
      await retype(user, control, date ? formatJalali(date) : String(value ?? ""));
      return true;
    }
    case "slider": {
      // A handle cannot be typed into: it is moved to the value.
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      await user.click(control);
      setValue?.call(control, String(value ?? ""));
      control.dispatchEvent(new Event("input", { bubbles: true }));
      await until(() => ((control as HTMLInputElement).value === String(value ?? "") ? true : null), `the value of "${name}"`);
      return true;
    }
    case "lookup": {
      // Opening the box lists the first choices; the one wanted is picked by its value.
      await user.click(control);
      await user.click(await part(`[data-ftg-option="${String(value)}"]`, `choice "${String(value)}"`));
      return true;
    }
    case "record-picker": {
      await user.click(await part("button", "the button"));
      // The list is in a dialog, which a kit may draw outside the field.
      await user.click(await until(() => document.querySelector<HTMLElement>(`[data-ftg-options] [data-ftg-option="${String(value)}"]`), `choice "${String(value)}" of "${name}"`));
      return true;
    }
    case "file":
    case "image": {
      const files = (Array.isArray(value) ? value : [value]).filter((entry): entry is File => entry instanceof File);
      if (files.length > 0 && user.upload) await user.upload(control as HTMLInputElement, (control as HTMLInputElement).multiple ? files : (files[0] as File));
      return true;
    }
    case "group": {
      for (const [key, entry] of Object.entries((value ?? {}) as Record<string, unknown>)) {
        await fillControl(user, await part(`[id="${control.id}-${key}"]`, `field "${key}"`), entry, `${name}.${key}`);
      }
      return true;
    }
    case "date-range": {
      // Both days at once ({ start, end }), or the first day alone.
      if (value !== null && typeof value === "object") {
        const range = value as { start?: unknown; end?: unknown };
        if (range.start !== undefined) await retype(user, control, String(range.start));
        if (range.end !== undefined) await retype(user, await part(`[id="${control.id}-end"]`, "the last day"), String(range.end));
        return true;
      }
      return false;
    }
    case "key-value": {
      const entries = Object.entries((value ?? {}) as Record<string, unknown>);
      for (const [index, [key, entry]] of entries.entries()) {
        await user.click(await part("[data-ftg-add-pair] button", "the add button"));
        await retype(user, await part(`[id="${control.id}--key-${index}"]`, `row ${index + 1}`), key);
        await retype(user, await part(`[id="${control.id}--value-${index}"]`, `row ${index + 1}`), String(entry ?? ""));
      }
      return true;
    }
    default:
      return false;
  }
}

async function fillControl(user: TestUser, control: HTMLElement, value: unknown, name: string): Promise<void> {
  if (await fillWidget(user, control, value, name)) return;
  {
    const text = String(value ?? "");

    if (control instanceof HTMLSelectElement) {
      // Options of a data source arrive asynchronously.
      await until(() => [...control.options].find((option) => option.value === text), `option "${text}" of "${name}"`);
      await user.selectOptions(control, text);
    } else if (control.getAttribute("role") === "radiogroup") {
      const radio = await until(() => [...control.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((input) => input.value === text), `choice "${text}" of "${name}"`);
      await user.click(radio);
    } else if (control instanceof HTMLInputElement && control.type === "checkbox") {
      if (control.checked !== Boolean(value)) await user.click(control);
    } else {
      await retype(user, control, text);
    }
  }
}

/** Clears a text-like field. */
export async function clearField(user: TestUser, name: string): Promise<void> {
  await user.clear(getControl(name));
}

/** Clicks the form's submit button. */
export async function submitForm(user: TestUser): Promise<void> {
  const form = await formReady();
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!button) throw new Error("ftg/testing: the form has no submit button. Render it with flatLayout(form).");
  await user.click(button);
}

/** A validation error response body in the shape the API's conventions describe. */
export function validationErrorBody(conventions: Conventions | undefined, errors: { field: string; message: string }[]): Record<string, unknown> {
  const convention = conventions?.validationErrors ?? defaultConvention;
  const body: Record<string, unknown> = {};
  const set = (path: string, value: unknown) => {
    const parts = path.split(".");
    let node = body;
    parts.slice(0, -1).forEach((part) => {
      node = (node[part] ??= {}) as Record<string, unknown>;
    });
    node[parts.at(-1) as string] = value;
  };
  if (convention.messagePath) set(convention.messagePath, "Validation failed");
  set(
    convention.errorsPath,
    errors.map((error) => ({ [convention.fieldKey]: error.field, [convention.messageKey]: error.message })),
  );
  return body;
}

export { createSampleApi, sampleDataSources, sampleRows, shapeTree } from "./sample-api";
export type { SampleApiOptions } from "./sample-api";
