import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildTableView, editFor, featureChoices, sketchTable } from "../src/cli/gen/table";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import { CliError } from "../src/cli/util/output";
import { createSampleApi } from "../src/testing";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const salesSpec = path.join(repoRoot, "examples", "sales-api.yaml");
const ledgerSpec = path.join(repoRoot, "examples", "ledger-api.yaml");
const scratch = path.join(repoRoot, ".tmp-stage3");
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const src = (file: string) => path.join(repoRoot, "src", file).replace(/\\/g, "/");

afterAll(() => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});

async function project(options: Parameters<typeof makeProject>[0] = {}) {
  const dir = makeProject({ tables: true, ...options });
  cpSync(salesSpec, path.join(dir, "openapi", "sales-api.yaml"));
  await runInit({ cwd: dir });
  return dir;
}

async function problem(run: Promise<unknown>): Promise<CliError["problem"] & { exitCode: number }> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return { ...error.problem, exitCode: error.exitCode };
    throw error;
  }
  throw new Error("expected the command to fail");
}

describe("editing rows in place, from the spec", () => {
  it("is offered where one row can be saved, and says why not elsewhere", async () => {
    const users = buildList(await loadSpec(exampleSpec, repoRoot), "listUsers", "core");
    const accounts = buildList(await loadSpec(ledgerSpec, repoRoot), "listAccounts", "core");
    expect(users.query.update).toEqual({ operationId: "updateUser", method: "PUT", path: "/users/{id}" });
    const choice = (ir: ReturnType<typeof buildList>) => featureChoices(ir).find((entry) => entry.name === "row-edit");
    expect(choice(users)).toMatchObject({ default: false, group: "Rows" });
    expect(choice(users)?.unavailable).toBeUndefined();
    expect(choice(accounts)?.unavailable).toBe("the API has no PUT or PATCH endpoint for one row");
  });

  it("is sketched with its pencil", async () => {
    const spec = await loadSpec(exampleSpec, repoRoot);
    const list = buildList(spec, "listUsers", "core");
    const sketch = sketchTable(buildTableView(list, "list-users", ["row-edit", "pagination"], editFor(spec, list, "core")), "listUsers");
    expect(sketch).toContain("✎ ⋯");
    expect(sketch).toContain("Enter saves, Escape cancels");
  });

  it("writes the endpoint and its inputs into the table's files, and the result passes validation", async () => {
    const dir = await project();
    const result = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["row-edit", "pagination"] }, tests: false });
    expect(result.ok).toBe(true);
    expect(result.validate).toMatchObject({ ok: true, errors: [] });

    const api = read(dir, "src/features/list-users/api/list-users.api.gen.ts");
    expect(api).toContain('import { defineOperation, defineQuery } from "ftg";');
    expect(api).toContain('update: { operationId: "updateUser", method: "PUT", path: "/users/{id}" }');
    expect(api).toContain("export const listUsersEditApiGen = defineOperation({");
    expect(api).toContain('{ kind: "nestedId", field: "countryId", from: "country", idKey: "id" }');

    const table = read(dir, "src/features/list-users/model/list-users.table.ts");
    expect(table).toContain('import { listUsersEditApiGen } from "../api/list-users.api.gen";');
    expect(table).toMatch(/\n  edit: \{\s+operation: listUsersEditApiGen,/);
    expect(table).toContain('{ name: "row-edit" }');
    // A reference is edited through its ID, with the options the project registers for it.
    expect(table).toMatch(/name: "countryId",\s+widget: "select",[\s\S]*?dataSource: "country\.options"/);
    // A table without the feature is written as before: no edit block, no second export.
    const plain = await project();
    await runGenerate({ cwd: plain, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tests: false });
    expect(read(plain, "src/features/list-users/model/list-users.table.ts")).not.toContain("\n  edit: {");
    expect(read(plain, "src/features/list-users/api/list-users.api.gen.ts")).not.toContain("defineOperation");
  });

  it("refuses the feature where the API cannot save a row, with exit code 2", async () => {
    const dir = await project();
    cpSync(ledgerSpec, path.join(dir, "openapi", "ledger-api.yaml"));
    const failure = await problem(runGenerate({ cwd: dir, from: "openapi/ledger-api.yaml", operations: [], tables: ["listAccounts"], tableFeatures: { listAccounts: ["row-edit"] }, tests: false }));
    expect(failure).toMatchObject({ code: "TABLE_FEATURE_UNAVAILABLE", exitCode: 2 });
    expect(failure.message).toContain("no PUT or PATCH endpoint for one row");
  });

  it("reports an edit block that is missing or points at fields the API does not have", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["row-edit", "pagination"] }, tests: false });
    const tablePath = path.join(dir, "src/features/list-users/model/list-users.table.ts");
    const original = readFileSync(tablePath, "utf8");

    writeFileSync(tablePath, original.replace("  edit: {", "  editing: {"));
    const missing = await runValidate({ cwd: dir });
    expect(codes(missing.errors)).toEqual(["TABLE_EDIT_MISSING"]);

    writeFileSync(tablePath, original.replace(/name: "firstName",(\s+)widget: "text"/, 'name: "firstNam",$1widget: "txt"'));
    const unknown = await runValidate({ cwd: dir });
    expect(codes(unknown.errors).sort()).toEqual(["TABLE_EDIT_FIELD_UNKNOWN", "WIDGET_UNKNOWN"]);
    expect([...missing.errors, ...unknown.errors].every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
  });

  it("lets the sample backend save a row, so a preview behaves like the real thing", async () => {
    const spec = await loadSpec(exampleSpec, repoRoot);
    const list = buildList(spec, "listUsers", "core");
    const view = buildTableView(list, "list-users", ["row-edit", "pagination"], editFor(spec, list, "core"));
    const table = { format: 1, id: view.id, model: list.model, query: list.query, columns: view.columns, filters: view.filters, rowActions: view.rowActions, features: view.features, pageSizes: view.pageSizes, pageSize: view.pageSize, density: "comfortable" as const, empty: view.empty };
    const api = createSampleApi([table], { rows: 3, delay: 0 });
    const first = ((await api.request({ method: "GET", path: "/users?page=0&size=20" })).data as { items: Record<string, unknown>[] }).items[0]!;
    const saved = await api.request({ method: "PUT", path: `/users/${String(first.id)}`, body: { firstName: "Changed", countryId: "x" } });
    expect(saved).toMatchObject({ status: 200, data: { id: first.id, firstName: "Changed" } });
    const again = ((await api.request({ method: "GET", path: "/users?page=0&size=20" })).data as { items: Record<string, unknown>[] }).items[0]!;
    expect(again.firstName).toBe("Changed");
    expect((await api.request({ method: "PUT", path: "/users/nobody", body: {} })).status).toBe(404);
  });
});

describe("a form with lines, from the spec", () => {
  const FORM = "src/features/create-invoice/model/create-invoice.form.ts";

  it("gets a grid of lines with a line total, and passes validation", async () => {
    const dir = await project();
    const result = await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["createInvoice", "updateInvoice"], tests: false });
    expect(result.ok).toBe(true);
    expect(result.validate).toMatchObject({ ok: true, errors: [] });
    const form = read(dir, FORM);
    expect(form).toContain('widget: "line-items"');
    expect(form).toMatch(/name: "quantity",\s+widget: "number",\s+label: \{ key: "invoice\.field\.lines\.quantity", default: "Quantity" \}/);
    expect(form).toMatch(/name: "lineTotal",[\s\S]*?compute: \{ kind: "product", of: \["quantity", "unitPrice"\] \},\s+aggregate: "sum"/);
    // The steps of a line are part of the endpoint's description: cents on the wire, dollars in the input.
    const api = read(dir, "src/features/update-invoice/api/update-invoice.api.gen.ts");
    expect(api).toMatch(/kind: "items",\s+field: "lines",\s+steps: \[/);
    expect(api).toContain('{ kind: "moneyUnits", field: "unitPrice", exponent: 2 }');
    expect(JSON.parse(read(dir, "src/messages/en.json"))).toMatchObject({ "invoice.field.lines": "Lines", "invoice.field.lines.unitPrice": "Unit price", "invoice.field.lines.lineTotal": "Total" });
  });

  it("reports a column that is not a field of a line, and a total worked out from nothing", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["createInvoice"], tests: false });
    const formPath = path.join(dir, FORM);
    const original = readFileSync(formPath, "utf8");

    writeFileSync(formPath, original.replace(/name: "taxable",(\s+)widget: "switch"/, 'name: "taxed",$1widget: "toggle"'));
    const column = await runValidate({ cwd: dir });
    expect(codes(column.errors).sort()).toEqual(["LINE_COLUMN_UNKNOWN", "WIDGET_UNKNOWN"]);
    expect(column.errors.find((error) => error.code === "LINE_COLUMN_UNKNOWN")?.message).toContain('"taxed" of "lines" is not a field of a line');

    writeFileSync(formPath, original.replace('of: ["quantity", "unitPrice"]', 'of: ["qty", "unitPrice"]'));
    const compute = await runValidate({ cwd: dir });
    expect(codes(compute.errors)).toEqual(["LINE_COMPUTE_UNKNOWN"]);
    expect([...column.errors, ...compute.errors].every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
  });
});

describe("generated tests for stage 3", () => {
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
      { find: /^ftg\\/table$/, replacement: ${JSON.stringify(src("table/index.ts"))} },
      { find: /^ftg$/, replacement: ${JSON.stringify(src("core/index.ts"))} },
      { find: /^@\\//, replacement: ${JSON.stringify(`${dir.replace(/\\/g, "/")}/src/`)} },
    ],
  },
  test: { include: ["src/**/*.test.tsx"], testTimeout: 20000 },
});
`,
    );
    const result = spawnSync(process.execPath, [path.join(repoRoot, "node_modules/vitest/vitest.mjs"), "run", "--root", dir], { encoding: "utf8" });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}`.replace(/\u001b\[[0-9;]*m/g, "") };
  }
  const titles = (text: string) => [...text.matchAll(/\n {2}it(?:\.todo)?\("([^"]+)"/g)].map((match) => match[1]);

  it("pass for a table edited in place and for forms with lines, and notice when saving a row breaks", async () => {
    const dir = await project({
      inside: scratch,
      devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" },
    });
    const table = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["row-edit", "pagination"] } });
    expect(table.ok).toBe(true);
    const tableTest = read(dir, "src/features/list-users/ui/list-users-table.test.tsx");
    expect(titles(tableTest)).toContain("edits a row in place and sends it to the API");
    expect(tableTest).toContain('http.put(`${BASE_URL}/users/:id`, async ({ request }) => {');
    expect(tableTest).toContain('expect(bodies.at(-1)).toMatchObject({ firstName: "Changed" });');

    const forms = await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["createInvoice", "updateInvoice"] });
    expect(forms.ok).toBe(true);
    // An invoice needs at least one line: the test adds one and types into its cells.
    expect(codes(forms.warnings)).not.toContain("TEST_VALUES_MISSING");
    const createTest = read(dir, "src/features/create-invoice/ui/create-invoice-form.test.tsx");
    expect(createTest).toMatch(/lines: \[\{ description: "Sample", quantity: 1, unitPrice: 0, taxable: false \}\]/);

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Test Files\s+3 passed \(3\)/);
    expect(first.status).toBe(0);

    // Teeth: without the endpoint the pencil is gone, and the generated test must notice.
    const tablePath = path.join(dir, "src/features/list-users/model/list-users.table.ts");
    writeFileSync(tablePath, readFileSync(tablePath, "utf8").replace('{ name: "row-edit" }', '{ name: "row-count" }'));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("edits a row in place and sends it to the API");
  }, 180000);
});
