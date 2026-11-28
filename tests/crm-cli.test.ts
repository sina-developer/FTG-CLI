// What the generator and ftg validate do for the CRM example (examples/crm-api.yaml): a
// reference to search for, an address with fields of its own, a document sent as a file.
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { planOptions } from "../src/cli/gen/options";
import { buildResource, pickWidget } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import type { FieldDef } from "../src/core";
import { makeProject, repoRoot } from "./helpers";

const crmSpec = path.join(repoRoot, "examples", "crm-api.yaml");
const spec = "openapi/crm-api.yaml";
const scratch = path.join(repoRoot, ".tmp-crm");
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const src = (file: string) => path.join(repoRoot, "src", file).replace(/\\/g, "/");
const field = (def: Partial<FieldDef>): FieldDef => ({ type: "string", required: false, ...def });
const TEST_DEPS = { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*" };

afterAll(() => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});

function runGeneratedTests(dir: string) {
  writeFileSync(
    path.join(dir, "vitest.config.mts"),
    `import { defineConfig } from "vitest/config";
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: [
      { find: /^ftg\\/form$/, replacement: ${JSON.stringify(src("form/index.ts"))} },
      { find: /^ftg\\/testing$/, replacement: ${JSON.stringify(src("testing/index.ts"))} },
      { find: /^ftg$/, replacement: ${JSON.stringify(src("core/index.ts"))} },
      { find: /^@\\//, replacement: ${JSON.stringify(`${dir.replace(/\\/g, "/")}/src/`)} },
    ],
  },
  test: { include: ["src/**/*.test.tsx"], testTimeout: 30000 },
});
`,
  );
  const result = spawnSync(process.execPath, [path.join(repoRoot, "node_modules/vitest/vitest.mjs"), "run", "--root", dir], { encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`.replace(/\u001b\[[0-9;]*m/g, "") };
}

describe("what the spec says, the form gets", () => {
  it("a search box for a reference whose list is long and can be searched", async () => {
    const loaded = await loadSpec(crmSpec, repoRoot);
    const ir = buildResource(loaded, "Customer", ["createCustomer"], "core");
    // Users are not named after the field, so the spec names their list (x-options-from).
    expect(ir.operations.createCustomer?.write.fields.accountManagerId?.relation).toEqual({ readField: "accountManager", idKey: "id", labelKey: "name", schema: "Reference", list: "listStaff", lookup: true });
    const pick = (def: Partial<FieldDef>, name = "ownerId") => pickWidget(field(def), name).name;
    expect(pick({ relation: { readField: "owner", idKey: "id", lookup: true } })).toBe("lookup");
    // A short list keeps its dropdown; a list of IDs keeps its chips.
    expect(pick({ relation: { readField: "owner", idKey: "id" } })).toBe("select");
    expect(pick({ type: "array", items: field({}), relation: { readField: "owners", idKey: "id", many: true, lookup: true } }, "ownerIds")).toBe("multi-select");

    const users = planOptions(loaded, "accountManager.options", "core", "listStaff")!;
    expect(users).toMatchObject({ entity: "staff", exportName: "accountManagerOptions", fileName: "account-manager.options.gen" });
    expect(users.def).toEqual({ format: 1, name: "accountManager.options", api: "core", entity: "staff", operation: "listStaff", path: "/staff", query: { page: 0, size: 50 }, itemsPath: "items", value: "id", label: "name", description: "email", search: { param: "q" } });
    // The rest of the list is reachable by searching, so nothing is cut short and nothing is warned about.
    expect(users.warnings).toEqual([]);
    // Without the hint there is no list called "accountManagers" to find.
    expect(planOptions(loaded, "accountManager.options", "core")).toBeUndefined();
  });

  it("a small form for an object with fields of its own, with the labels the spec gives them", async () => {
    const ir = buildResource(await loadSpec(crmSpec, repoRoot), "Customer", ["updateCustomer"], "core");
    const view = buildFormView(ir, "updateCustomer", findPreset("two-column")!);
    const address = view.sections.flatMap((section) => section.fields).find((entry) => entry.name === "address")!;
    expect(address.widget).toBe("group");
    expect(address.columns?.find((column) => column.name === "country")?.choices?.map((choice) => choice.label.default)).toEqual(["Iran", "Germany", "Türkiye"]);
    expect(view.messages["customer.enum.address.country.TR"]).toBe("Türkiye");
    const operation = ir.operations.updateCustomer!;
    expect(operation.toForm).toContainEqual({ kind: "fields", field: "address", steps: [{ kind: "copy", field: "street" }, { kind: "copy", field: "city" }, { kind: "copy", field: "postalCode" }, { kind: "copy", field: "country" }] });
    expect(operation.toWrite.find((step) => step.kind === "fields")).toMatchObject({ field: "address", required: true });
    // A reference is not something to type field by field; a map has no fields of its own.
    const pick = (def: Partial<FieldDef>) => pickWidget(field(def), "value").name;
    expect(pick({ type: "object", fields: { id: field({}) }, relation: { readField: "x", idKey: "id" } })).not.toBe("group");
    expect(pick({ type: "object", additional: field({}) })).toBe("key-value");
  });

  it("a file input for a file, sent as form data, with the limits of x-file", async () => {
    const ir = buildResource(await loadSpec(crmSpec, repoRoot), "Customer", ["uploadCustomerDocument"], "core");
    const operation = ir.operations.uploadCustomerDocument!;
    expect(operation.encoding).toBe("multipart");
    expect(operation.write.fields.file).toEqual({ type: "string", required: true, format: "binary", file: { accept: ["application/pdf", "image/png", "image/jpeg"], maxBytes: 5242880 } });
    const pick = (def: Partial<FieldDef>, name: string) => pickWidget(field(def), name);
    expect(pick({ format: "binary" }, "document").name).toBe("file");
    expect(pick({ format: "binary" }, "avatar").name).toBe("image");
    expect(pick({ type: "array", items: field({ format: "binary" }) }, "photos").name).toBe("image");
    // "Upload first": the field keeps an ID or an address, and the spec says it is a file's.
    const byId = pick({ file: { accept: ["image/png", "image/jpeg"], maxBytes: 1000 } }, "attachmentId");
    expect(byId.name).toBe("image");
    expect(byId.options?.("attachmentId", field({ file: { accept: ["image/png", "image/jpeg"], maxBytes: 1000 } }))).toEqual({ accept: "image/png,image/jpeg", maxSize: 1000, upload: "files" });
    expect(pick({ file: {} }, "contractFileId").name).toBe("file");
    // A JSON endpoint is not form data.
    expect(buildResource(await loadSpec(crmSpec, repoRoot), "Customer", ["createCustomer"], "core").operations.createCustomer?.encoding).toBeUndefined();
  });
});

describe("ftg generate and ftg validate", () => {
  it("write the forms, the source of the search box, and tests that pass", async () => {
    const dir = makeProject({ inside: scratch, devDependencies: TEST_DEPS });
    cpSync(crmSpec, path.join(dir, "openapi", "crm-api.yaml"));
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createCustomer", "updateCustomer", "uploadCustomerDocument"] });
    expect(result.ok).toBe(true);
    expect(result.dataSources).toEqual({ generated: [{ name: "accountManager.options", operation: "listStaff", file: "src/entities/staff/api/account-manager.options.gen.ts" }], toRegister: [] });
    expect(read(dir, "src/entities/staff/api/account-manager.options.gen.ts")).toContain('search: { param: "q" }');
    const form = read(dir, "src/features/create-customer/model/create-customer.form.ts");
    expect(form).toMatch(/name: "accountManagerId",\s+widget: "lookup",/);
    expect(form).toMatch(/name: "address",\s+widget: "group",/);
    expect(read(dir, "src/features/upload-customer-document/api/upload-customer-document.api.gen.ts")).toContain('encoding: "multipart"');
    expect(read(dir, "src/features/upload-customer-document/model/upload-customer-document.form.ts")).toMatch(/widget: "file",/);
    // The upload's request body is form data, which the generated test does not read: said, not guessed.
    expect(read(dir, "src/features/upload-customer-document/ui/upload-customer-document-form.test.tsx")).toContain("it.todo(");
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);

    const run = runGeneratedTests(dir);
    expect(run.output).toMatch(/Test Files\s+3 passed \(3\)/);
    expect(run.status).toBe(0);
  }, 240000);

  it("say what a file, a range and their options still need", async () => {
    const dir = makeProject();
    cpSync(crmSpec, path.join(dir, "openapi", "crm-api.yaml"));
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createCustomer"], tests: false });
    const formPath = path.join(dir, "src/features/create-customer/model/create-customer.form.ts");
    const original = readFileSync(formPath, "utf8");
    const edit = (change: (text: string) => string) => {
      const changed = change(original);
      expect(changed).not.toBe(original);
      writeFileSync(formPath, changed);
    };
    const start = /(name: "contractStart",\s+widget: )"date"/;
    const end = /\{\s+name: "contractEnd",\s+widget: "date",\s+label: \{[^}]+\},\s+\},?/;

    // A range that does not say where its last day goes.
    edit((text) => text.replace(start, '$1"date-range"'));
    expect((await runValidate({ cwd: dir })).errors).toContainEqual(expect.objectContaining({ code: "WIDGET_OPTION_MISSING", option: "end" }));
    // A last day that is not a field of the form.
    edit((text) => text.replace(start, '$1"date-range", options: { end: "contractFinish" }'));
    expect((await runValidate({ cwd: dir })).errors).toContainEqual(expect.objectContaining({ code: "WIDGET_FIELD_UNKNOWN", message: expect.stringContaining('"contractFinish"') }));
    // A last day with no view: it would never be sent.
    edit((text) => text.replace(start, '$1"date-range", options: { end: "contractEnd" }').replace(end, ""));
    expect(codes((await runValidate({ cwd: dir })).errors)).toContain("WIDGET_FIELD_NOT_IN_FORM");
    // As it should be: the first day is the range, the last day is hidden.
    edit((text) => text.replace(start, '$1"date-range", options: { end: "contractEnd" }').replace(/(name: "contractEnd",\s+widget: )"date"/, '$1"hidden"'));
    expect((await runValidate({ cwd: dir })).errors).toEqual([]);

    // A file on a field that is not a file in the API has to be sent somewhere first.
    edit((text) => text.replace(/(name: "email",\s+widget: )"email"/, '$1"file"'));
    expect((await runValidate({ cwd: dir })).errors).toContainEqual(expect.objectContaining({ code: "FILE_NEEDS_UPLOADER" }));
    edit((text) => text.replace(/(name: "email",\s+widget: )"email"/, '$1"file", options: { upload: "files" }'));
    const unregistered = await runValidate({ cwd: dir });
    expect(unregistered.errors).toEqual([]);
    expect(codes(unregistered.warnings)).toContain("UPLOADER_UNREGISTERED");
    const config = path.join(dir, "ftg.config.ts");
    writeFileSync(config, readFileSync(config, "utf8").replace("dataSources: []", 'dataSources: [], uploaders: ["files"]'));
    expect(codes((await runValidate({ cwd: dir })).warnings)).not.toContain("UPLOADER_UNREGISTERED");
  }, 90000);
});
