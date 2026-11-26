import type { Conventions, FormDef, ValidationErrorConvention } from "../core/types";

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
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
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
    if (Array.isArray(value)) {
      // A grid of lines: add each line, then fill its cells like any other control.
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

async function fillControl(user: TestUser, control: HTMLElement, value: unknown, name: string): Promise<void> {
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
      await user.clear(control);
      // `{` and `[` start key descriptors in user-event; doubling them types the character.
      if (text !== "") await user.type(control, text.replace(/[{[]/g, "$&$&"));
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

export { createSampleApi, sampleRows, shapeTree } from "./sample-api";
export type { SampleApiOptions } from "./sample-api";
