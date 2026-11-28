import { initialValues } from "../../core/form-values";
import { applyToWrite, builtinTransforms } from "../../core/transforms";
import type { FieldDef, FieldView, OperationDef } from "../../core/types";
import { PACKAGE_NAME } from "../../core/version";
import { shapeToZod } from "../../core/zod";
import { projectMetas } from "../project/widgets";
import type { Diagnostic, ResourceIR } from "../openapi/ir";
import { printTs, raw } from "../util/print-ts";
import { buildPayload } from "../../form/submit";
import { buildRecord, pick, pickOther } from "./fixtures";
import type { FormView } from "./form";

const TEXT_WIDGETS = new Set(["text", "email", "password", "phone", "textarea", "number", "money", "url", "slug", "color"]);

export type TestRunner = "vitest" | "jest";

/** Packages a generated test needs, per runner. */
export const testDependencies: Record<TestRunner, string[]> = {
  vitest: ["vitest", "jsdom", "@testing-library/react", "@testing-library/user-event", "msw"],
  jest: ["jest", "jest-fixed-jsdom", "@testing-library/react", "@testing-library/user-event", "msw"],
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type FormTest = { content: string; warnings: Diagnostic[] };

/**
 * The test file of one form. It checks the form's data contract: the fields are there, required
 * fields report errors, the request body matches the write shape, and server errors land on
 * their fields. Values are worked out here, once, so the test reads as plain expectations.
 */
export function buildFormTest(
  ir: ResourceIR,
  operationId: string,
  view: FormView,
  runner: TestRunner,
  imports: { conventions: string },
): FormTest {
  const operation = ir.operations[operationId] as OperationDef;
  const warnings: Diagnostic[] = [];
  const views: FieldView[] = view.sections.flatMap((section) => section.fields);
  const metas = projectMetas();
  const drawn = views.filter((entry) => !metas[entry.widget]?.hidden);
  const fields = operation.write.fields;
  const isEdit = operation.kind !== "create";
  const requiredDrawn = drawn.filter((entry) => fields[entry.name]?.required).map((entry) => entry.name);
  // What an untouched form reports on submit. Worked out by validating the empty form, because
  // "required" does not always mean "can be empty": a required on/off field always has a value.
  const emptyCheck = shapeToZod({ fields }).safeParse(applyToWrite(operation.toWrite, initialValues(views, operation, undefined, undefined, metas)));
  const emptyErrors = new Set(emptyCheck.success ? [] : emptyCheck.error.issues.map((issue) => String(issue.path[0] ?? "")));
  const invalidWhenEmpty = drawn.map((entry) => entry.name).filter((name) => emptyErrors.has(name));
  const unsupported: string[] = [];

  // Create: what a person types into the required fields. Edit: the record the form loads.
  const input: Record<string, unknown> = {};
  let record: Record<string, unknown> | undefined;
  let formValues: Record<string, unknown>;
  if (isEdit) {
    record = buildRecord(ir.model, operation);
    formValues = initialValues(views, operation, record, undefined, metas);
  } else {
    for (const name of requiredDrawn) {
      const value = pick(name, fields[name] as FieldDef, "input", ir.model.fields[name]?.example);
      if (value === undefined) unsupported.push(name);
      else input[name] = value;
    }
    for (const entry of views) {
      if (fields[entry.name]?.required && metas[entry.widget]?.hidden) unsupported.push(entry.name);
    }
    formValues = { ...initialValues(views, operation, undefined, undefined, metas), ...input };
  }

  // A form that sends only what changed has to change something before it sends anything: one plain text field.
  const partial = isEdit && operation.partial === true;
  const changedField = partial ? drawn.find((entry) => (entry.widget === "text" || entry.widget === "textarea") && fields[entry.name]?.type === "string" && pickOther(entry.name, fields[entry.name] as FieldDef, formValues[entry.name]) !== undefined) : undefined;
  const changedValue = changedField ? pickOther(changedField.name, fields[changedField.name] as FieldDef, formValues[changedField.name]) : undefined;
  const changedBody = changedField ? buildPayload(operation, [], { ...formValues, [changedField.name]: changedValue }, builtinTransforms, undefined, formValues) : undefined;

  const body: Record<string, unknown> = partial && changedBody ? changedBody.payload : applyToWrite(operation.toWrite, formValues);
  const checked = partial ? { success: true as const } : shapeToZod({ fields }).safeParse(body);
  if (partial && !changedField) unsupported.push("(a text field to change)");
  if (!checked.success) {
    for (const issue of checked.error.issues) {
      const name = String(issue.path[0] ?? "");
      if (name && !unsupported.includes(name)) unsupported.push(name);
    }
  }
  if (!isEdit) {
    // A typed local time becomes a UTC instant that depends on the machine's timezone.
    for (const [name, value] of Object.entries(input)) {
      if (fields[name]?.type === "datetime") body[name] = raw(`new Date(${JSON.stringify(value)}).toISOString()`);
    }
  }
  const todo =
    operation.encoding === "multipart"
      ? "this endpoint takes form data, which this test does not read"
      : unsupported.length > 0
        ? `no valid test value could be worked out for: ${unsupported.join(", ")}`
        : undefined;
  if (todo) {
    warnings.push({
      code: "TEST_VALUES_MISSING",
      operation: operationId,
      message: `The test of "${operationId}" cannot check the request body: ${todo}.`,
      fix: `Fill in the values in the test file (${view.componentFile}.test.tsx) and turn its it.todo entries into tests.`,
    });
  }

  const method = operation.method.toLowerCase();
  const mswPath = operation.path.replace(/\{(\w+)\}/g, ":$1");
  const params = [...operation.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string);
  const paramsProp = params.length > 0 ? ` params={${printTs(Object.fromEntries(params.map((name) => [name, "1"])))}}` : "";
  const loadsRecord = isEdit && Boolean(operation.readOperation);
  const initialProp = isEdit && !loadsRecord ? " initial={record}" : "";
  const successStatus = operation.kind === "create" ? 201 : 200;
  const errorStatus = operation.validationErrorStatus?.[0] ?? 422;
  const errorField = drawn[0]?.name;
  const dataSources = Object.fromEntries(
    drawn
      .filter((entry) => entry.dataSource)
      .map((entry) => {
        const held = isEdit ? formValues[entry.name] : input[entry.name];
        // A field of several choices offers the first one it holds.
        const value = Array.isArray(held) ? held[0] : held;
        return [entry.dataSource as string, raw(`async () => [{ value: ${JSON.stringify(String(value ?? "1"))}, label: "Option 1" }]`)];
      }),
  );
  const hasDataSources = Object.keys(dataSources).length > 0;

  const header =
    runner === "vitest"
      ? `// @vitest-environment jsdom`
      : `/**\n * @jest-environment jest-fixed-jsdom\n */`;
  const runnerImport =
    runner === "vitest"
      ? `import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";`
      : `import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";`;

  const helpers = ["createTestApi", "fieldError", "flatLayout", "formReady", "getField", "invalidFields", "submitForm", "testUi", "validationErrorBody"];
  const emptied = isEdit ? drawn.find((entry) => fields[entry.name]?.required && TEXT_WIDGETS.has(entry.widget))?.name : undefined;
  if (!isEdit || (isEdit && operation.partial === true)) helpers.push("fillForm");
  if (isEdit) helpers.push("getControl");
  if (emptied) helpers.push("clearField");
  helpers.sort();

  const handlers: string[] = [];
  if (loadsRecord) {
    handlers.push(`  http.get(\`\${BASE_URL}${mswPath}\`, () => HttpResponse.json(record)),`);
  }
  handlers.push(
    `  http.${method}(\`\${BASE_URL}${mswPath}\`, async ({ request }) => {\n    requests.push(await request.json());\n    return HttpResponse.json(${isEdit ? "record" : "{}"}, { status: ${successStatus} });\n  }),`,
  );

  const lines: string[] = [];
  const push = (text = "") => lines.push(text);

  push(header);
  push(`// Generated by ftg for the "${operationId}" form. Yours to extend: regenerating asks before replacing your edits.`);
  push(`// It checks the form's data contract against a mock server: the fields, required errors, the request`);
  push(`// body and where server errors land. It draws with ftg's native-element test kit and one flat layout,`);
  push(`// so it does not depend on the UI kit or on the form being a wizard or tabs.`);
  push(`import { cleanup, render, waitFor } from "@testing-library/react";`);
  push(`import userEvent from "@testing-library/user-event";`);
  push(`import { http, HttpResponse } from "msw";`);
  push(`import { setupServer } from "msw/node";`);
  push(runnerImport);
  if (!(isEdit && operation.partial === true)) push(`import { shapeToZod } from "${PACKAGE_NAME}";`);
  push(`import { FtgForm, FtgProvider } from "${PACKAGE_NAME}/form";`);
  push(`import { ${helpers.join(", ")} } from "${PACKAGE_NAME}/testing";`);
  push(`import conventions from "${imports.conventions}";`);
  push(`import { ${view.exportName} } from "../model/${view.feature}.form";`);
  push();
  push(`const BASE_URL = "http://api.test";`);
  push(`const form = flatLayout(${view.exportName});`);
  push(`const operation = form.operation;`);
  push();
  if (record) {
    push(`/** The record the form edits, as the API returns it. */`);
    push(`const record = ${printTs(record)};`);
    push();
    push(partial ? `/** The request body after one field was changed: that field, and what is always sent. */` : `/** The request body an unchanged form must send back. */`);
  } else {
    push(`/** What a person enters to fill every required field. */`);
    push(`const input = ${printTs(input)};`);
    push();
    push(`/** The request body those values must produce. */`);
  }
  push(`const expectedBody = ${printTs(body)};`);
  push();
  if (hasDataSources) {
    push(`/** Stand-ins for the option loaders the form uses. */`);
    push(`const dataSources = ${printTs(dataSources)};`);
    push();
  }
  push(`/** Request bodies the mock server received. */`);
  push(`const requests: unknown[] = [];`);
  push(`const server = setupServer(`);
  push(handlers.join("\n"));
  push(`);`);
  push();
  // No options: the name of the unhandled-request option differs between MSW 2 and 3.
  push(`beforeAll(() => server.listen());`);
  push(`afterEach(() => {`);
  push(`  cleanup();`);
  push(`  server.resetHandlers();`);
  push(`  requests.length = 0;`);
  push(`});`);
  push(`afterAll(() => server.close());`);
  push();
  push(`function mount() {`);
  push(`  render(`);
  push(`    <FtgProvider ui={testUi} apis={{ [operation.api]: createTestApi(BASE_URL, conventions) }}${hasDataSources ? " dataSources={dataSources}" : ""}>`);
  push(`      <FtgForm form={form}${paramsProp}${initialProp} />`);
  push(`    </FtgProvider>,`);
  push(`  );`);
  push(`  return userEvent.setup();`);
  push(`}`);
  push();
  push(`describe("${view.feature} form", () => {`);

  // 1. It renders.
  push(`  it("renders every field", async () => {`);
  push(`    mount();`);
  push(`    await formReady();`);
  for (const entry of drawn) {
    push(`    expect(getField(${JSON.stringify(entry.name)}).textContent).toMatch(/^${escapeRegExp(entry.label.default).replace(/\//g, "\\/")}/);`);
  }
  push(`  });`);
  push();

  if (isEdit) {
    const shown = drawn.filter((entry) => TEXT_WIDGETS.has(entry.widget) && formValues[entry.name] !== "" && formValues[entry.name] !== null);
    push(`  it("${loadsRecord ? "loads the record and shows its values" : "shows the record's values"}", async () => {`);
    push(`    mount();`);
    push(`    await formReady();`);
    push(`    await waitFor(() => {`);
    for (const entry of shown) {
      push(`      expect((getControl(${JSON.stringify(entry.name)}) as HTMLInputElement).value).toBe(${JSON.stringify(String(formValues[entry.name]))});`);
    }
    if (shown.length === 0) push(`      expect(getField(${JSON.stringify(errorField ?? "")})).toBeTruthy();`);
    push(`    });`);
    push(`  });`);
    push();
  }

  // 2. Required-field errors show.
  if (!isEdit) {
    push(`  it("shows an error on each required field and sends nothing", async () => {`);
    push(`    const user = mount();`);
    push(`    await submitForm(user);`);
    push(`    await waitFor(() => expect(invalidFields()).toEqual(${printTs(invalidWhenEmpty, 2)}));`);
    push(`    expect(requests).toEqual([]);`);
    push(`  });`);
    push();
  } else if (emptied) {
    push(`  it("shows an error when a required field is emptied and sends nothing", async () => {`);
    push(`    const user = mount();`);
    push(`    await formReady();`);
    push(`    await waitFor(() => expect((getControl(${JSON.stringify(emptied)}) as HTMLInputElement).value).not.toBe(""));`);
    push(`    await clearField(user, ${JSON.stringify(emptied)});`);
    push(`    await submitForm(user);`);
    push(`    await waitFor(() => expect(invalidFields()).toEqual([${JSON.stringify(emptied)}]));`);
    push(`    expect(requests).toEqual([]);`);
    push(`  });`);
    push();
  }

  const act = !isEdit
    ? [`    await fillForm(user, input);`]
    : partial && changedField
      ? [
          `    await formReady();`,
          `    await waitFor(() => expect((getControl(${JSON.stringify(changedField.name)}) as HTMLInputElement).value).toBe(${JSON.stringify(String(formValues[changedField.name] ?? ""))}));`,
          `    await fillForm(user, { ${changedField.name}: ${JSON.stringify(changedValue)} });`,
        ]
      : [`    await formReady();`];

  if (partial) {
    push(`  it("sends nothing when nothing was changed", async () => {`);
    push(`    const user = mount();`);
    push(`    await formReady();`);
    push(`    await submitForm(user);`);
    push(`    await waitFor(() => expect(document.querySelector("[data-ftg-form-info]")?.textContent).toBe("Nothing was changed."));`);
    push(`    expect(requests).toEqual([]);`);
    push(`  });`);
    push();
  }

  // 3. The submit payload matches the write shape.
  const bodyTitle = partial ? "sends only the field that was changed" : "sends a request body that matches the write shape";
  if (todo) {
    push(`  it.todo("${bodyTitle} (${todo})");`);
  } else {
    push(`  it("${bodyTitle}", async () => {`);
    push(`    const user = mount();`);
    act.forEach((line) => push(line));
    push(`    await submitForm(user);`);
    push(`    await waitFor(() => expect(requests).toHaveLength(1));`);
    push(`    expect(requests[0]).toEqual(expectedBody);`);
    if (!partial) push(`    expect(shapeToZod(operation.write).safeParse(requests[0]).success).toBe(true);`);
    push(`  });`);
  }
  push();

  // 4. Server errors land on the right fields.
  const serverTitle = "puts a server validation error on its field";
  if (todo || !errorField) {
    push(`  it.todo("${serverTitle}${todo ? ` (${todo})` : ""}");`);
  } else {
    push(`  it("${serverTitle}", async () => {`);
    push(`    const error = { field: ${JSON.stringify(errorField)}, message: "Rejected by the server" };`);
    push(`    server.use(http.${method}(\`\${BASE_URL}${mswPath}\`, () => HttpResponse.json(validationErrorBody(conventions, [error]), { status: ${errorStatus} })));`);
    push(`    const user = mount();`);
    act.forEach((line) => push(line));
    push(`    await submitForm(user);`);
    push(`    await waitFor(() => expect(fieldError(error.field)).toBe(error.message));`);
    push(`    expect(invalidFields()).toEqual([error.field]);`);
    push(`  });`);
  }
  push(`});`);
  push();

  return { content: lines.join("\n"), warnings };
}
