import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runAccessSet } from "../src/cli/actions/access";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { makeProject, repoRoot } from "./helpers";

const salesSpec = path.join(repoRoot, "examples", "sales-api.yaml");
const scratch = path.join(repoRoot, ".tmp-partial");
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

describe("ftg generate for a PATCH endpoint", () => {
  it("marks the endpoint as sending only what changed, and names what always goes with it", async () => {
    const dir = await project();
    const result = await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["patchCustomer", "updateCustomer"], tests: false });
    expect(result.ok).toBe(true);
    const patch = read(dir, "src/features/patch-customer/api/patch-customer.api.gen.ts");
    expect(patch).toContain('method: "PATCH"');
    expect(patch).toContain("partial: true,");
    expect(patch).toContain('alwaysSend: ["version"],');
    // A PUT is written as before.
    const put = read(dir, "src/features/update-customer/api/update-customer.api.gen.ts");
    expect(put).not.toContain("partial");
    expect((await runValidate({ cwd: dir })).ok).toBe(true);
  });

  it("saves rows edited in a table through PATCH when the API has both", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: [], tables: ["listCustomers"], tableFeatures: { listCustomers: ["batch-edit", "pagination"] }, tests: false });
    const api = read(dir, "src/features/list-customers/api/list-customers.api.gen.ts");
    expect(api).toContain('update: { operationId: "patchCustomer", method: "PATCH", path: "/customers/{id}" }');
    expect(api).toMatch(/listCustomersEditApiGen = defineOperation\(\{[\s\S]*?partial: true,/);
  });
});

describe("ftg validate with limited fields", () => {
  it("warns when an endpoint that takes the whole record meets a field that can be limited, and stops once the API is said to be safe", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["updateCustomer", "patchCustomer"], tests: false });
    await runAccessSet({ cwd: dir, entity: "customer", changes: [{ target: "fields", names: ["creditLimit"], edit: "customer.credit.edit" }] });

    const first = await runValidate({ cwd: dir });
    expect(first.ok).toBe(true);
    const warning = (first.warnings as { code: string; operation?: string; message: string; fix: string }[]).filter((entry) => entry.code === "ACCESS_FULL_UPDATE");
    // The PUT is named; the PATCH, which sends only what changed, is not.
    expect(warning.map((entry) => entry.operation)).toEqual(["updateCustomer"]);
    expect(warning[0]?.message).toContain('"updateCustomer" sends the whole record, and "creditLimit" can be limited');
    expect(warning[0]?.fix).toContain("ignoresUnauthorizedFields: true");

    // The backend keeps what is missing: say so in the api file, and the warning goes.
    const apiPath = path.join(dir, "src/features/update-customer/api/update-customer.api.ts");
    writeFileSync(apiPath, readFileSync(apiPath, "utf8").replace("extendOperation(updateCustomerApiGen, {})", "extendOperation(updateCustomerApiGen, { ignoresUnauthorizedFields: true })"));
    expect(codes((await runValidate({ cwd: dir })).warnings)).not.toContain("ACCESS_FULL_UPDATE");
  });

  it("does not call a required field a problem for a request that sends only what changed", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["patchCustomer"], tests: false });
    // The version is required by the PATCH; limiting it would be flagged for a full update, not here.
    const set = await runAccessSet({ cwd: dir, entity: "customer", changes: [{ target: "fields", names: ["version"], edit: "customer.version.edit" }] });
    expect(codes(set.warnings)).not.toContain("ACCESS_REQUIRED_FIELD");
    const validation = await runValidate({ cwd: dir });
    expect(codes(validation.warnings)).not.toContain("ACCESS_REQUIRED_FIELD");
    expect(codes(validation.warnings)).not.toContain("ACCESS_FULL_UPDATE");
  });
});

describe("generated tests for a PATCH form", () => {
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

  it("change one field and expect only that field, and notice when the whole record is sent instead", async () => {
    const dir = await project({
      inside: scratch,
      devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*" },
    });
    const result = await runGenerate({ cwd: dir, from: "openapi/sales-api.yaml", operations: ["patchCustomer", "updateCustomer"] });
    expect(result.ok).toBe(true);
    expect(codes(result.warnings)).not.toContain("TEST_VALUES_MISSING");
    const test = read(dir, "src/features/patch-customer/ui/patch-customer-form.test.tsx");
    expect(titles(test)).toEqual(["renders every field", "loads the record and shows its values", "sends nothing when nothing was changed", "sends only the field that was changed", "puts a server validation error on its field"]);
    // One field is typed over; the expected request holds that field and the version, nothing else.
    expect(test).toMatch(/const expectedBody = \{ name: "[^"]+", version: 1 \};/);
    // The PUT form's test is as it always was.
    expect(titles(read(dir, "src/features/update-customer/ui/update-customer-form.test.tsx"))).toContain("sends a request body that matches the write shape");

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Test Files\s+2 passed \(2\)/);
    expect(first.status).toBe(0);

    // Teeth: switch the behaviour off in the api file, and the generated test must notice the whole record going out.
    const apiPath = path.join(dir, "src/features/patch-customer/api/patch-customer.api.ts");
    writeFileSync(apiPath, readFileSync(apiPath, "utf8").replace("extendOperation(patchCustomerApiGen, {})", "extendOperation(patchCustomerApiGen, { partial: false })"));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("sends only the field that was changed");
  }, 180000);
});
