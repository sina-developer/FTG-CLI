import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { equivalentCommand, runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { buildFormTest } from "../src/cli/gen/tests";
import { buildResource } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const spec = "openapi/core-api.yaml";
const CREATE_TEST = "src/features/create-user/ui/create-user-form.test.tsx";
const UPDATE_TEST = "src/features/update-user/ui/update-user-form.test.tsx";
const scratch = path.join(repoRoot, ".tmp");
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const src = (file: string) => path.join(repoRoot, "src", file).replace(/\\/g, "/");

afterAll(() => {
  // Windows can hold a just-closed folder for a moment; leftovers are ignored by git and removed next run.
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});

/** Runs the generated tests the way a project would, with the package resolved from this repo's source. */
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

describe("generated form tests", () => {
  it("are not written without a test runner, and say why", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect(existsSync(path.join(dir, CREATE_TEST))).toBe(false);
    expect((result.warnings as { code: string }[]).map((warning) => warning.code)).toContain("TEST_RUNNER_MISSING");

    const quiet = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], tests: false });
    expect((quiet.warnings as { code: string }[]).map((warning) => warning.code)).not.toContain("TEST_RUNNER_MISSING");
    expect(equivalentCommand({ from: spec, operations: ["createUser"], tests: false })).toBe("ftg generate form --from openapi/core-api.yaml --operation createUser --no-tests");
  });

  it("use the project's runner and name the packages that are missing", async () => {
    const jest = makeProject({ devDependencies: { jest: "^30.0.0" } });
    await runInit({ cwd: jest });
    const result = await runGenerate({ cwd: jest, from: spec, operations: ["createUser"] });
    const content = read(jest, CREATE_TEST);
    // Split so this file itself is not read as asking for that environment.
    expect(content).toContain(["@jest", "environment jest-fixed-jsdom"].join("-"));
    expect(content).toContain('from "@jest/globals";');
    expect(content).not.toContain("vitest");
    const missing = (result.warnings as { code: string; fix: string }[]).find((warning) => warning.code === "TEST_DEPS_MISSING");
    expect(missing?.fix).toBe("npm i -D jest-fixed-jsdom @testing-library/react @testing-library/user-event msw");
  });

  it("marks what it cannot work out as todo instead of guessing", async () => {
    const ir = buildResource(await loadSpec(exampleSpec, repoRoot), "User", ["createUser"], "core");
    // A required field whose format no stock value satisfies.
    ir.operations.createUser!.write.fields.nationalCode = { type: "string", required: true, pattern: "^Z{3}-[0-9]{9}$" };
    const view = buildFormView(ir, "createUser", findPreset("single")!);
    const test = buildFormTest(ir, "createUser", view, "vitest", { conventions: "@/ftg/apis/core/conventions" });
    expect(test.warnings.map((warning) => warning.code)).toEqual(["TEST_VALUES_MISSING"]);
    expect(test.content).toContain('it.todo("sends a request body that matches the write shape (no valid test value could be worked out for: nationalCode)");');
    // What can still be checked is checked.
    expect(test.content).toContain('it("renders every field"');
    expect(test.content).toContain('it("shows an error on each required field and sends nothing"');
  });

  it("does not expect a required-field error where a field can never be empty", async () => {
    const ir = buildResource(await loadSpec(exampleSpec, repoRoot), "User", ["createUser"], "core");
    // A required on/off field: it always has a value, so an untouched form is valid there.
    ir.operations.createUser!.write.fields.newsletter = { type: "boolean", required: true };
    const view = buildFormView(ir, "createUser", findPreset("single")!);
    const test = buildFormTest(ir, "createUser", view, "vitest", { conventions: "@/ftg/apis/core/conventions" });
    expect(test.warnings).toEqual([]);
    expect(test.content).toContain('expect(invalidFields()).toEqual(["firstName", "lastName", "email", "status", "countryId"])');
    // It is still part of what gets filled in and sent.
    expect(test.content).toMatch(/const input = \{[^}]*newsletter: true/);
    expect(test.content).toMatch(/const expectedBody = \{[^}]*newsletter: true/);
  });

  it("pass when run, whatever the layout, and fail when the form breaks its contract", async () => {
    const dir = makeProject({ inside: scratch, devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*" } });
    await runInit({ cwd: dir });
    // Wizard and tabs on purpose: the tests must not depend on the layout.
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], layouts: { createUser: "wizard", updateUser: "tabs" } });
    expect(result.ok).toBe(true);
    expect((result.warnings as { code: string }[]).filter((warning) => warning.code.startsWith("TEST_"))).toEqual([]);
    expect((result.forms as { test?: string }[]).map((form) => form.test)).toEqual([CREATE_TEST, UPDATE_TEST]);

    const create = read(dir, CREATE_TEST);
    expect(create).toContain("// @vitest-environment jsdom");
    expect(create).toContain('import conventions from "@/ftg/apis/core/conventions";');
    expect(create).toContain('import { createUserForm } from "../model/create-user.form";');
    // Concrete values, so the file reads as plain expectations.
    expect(create).toContain('firstName: "Sara"');
    expect(create).toContain('status: "active"');
    expect(create).toContain("birthDate: null");
    expect(create).toContain('await waitFor(() => expect(invalidFields()).toEqual(["firstName", "lastName", "email", "status", "countryId"]));');
    const update = read(dir, UPDATE_TEST);
    expect(update).toContain("http.get(`${BASE_URL}/users/:id`, () => HttpResponse.json(record)),");
    expect(update).toContain('<FtgForm form={form} params={{ id: "1" }} />');
    expect(update).toContain("version: 1");

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Tests\s+9 passed \(9\)/);
    expect(first.status).toBe(0);

    // Regenerating leaves an untouched test alone; a hand-edited one is never replaced silently.
    const again = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"] });
    expect((again.files as { path: string; action: string }[]).find((file) => file.path === CREATE_TEST)?.action).toBe("unchanged");

    // Teeth: hide a required field from the user and the generated test must notice.
    const formPath = path.join(dir, "src/features/create-user/model/create-user.form.ts");
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace('widget: "email"', 'widget: "hidden"'));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("create-user-form.test.tsx");
    expect(broken.output).toMatch(/the form has no visible field "email"/);
  }, 120000);

  it("pass for a table too, and fail when the table stops asking the API for pages", async () => {
    const dir = makeProject({
      inside: scratch,
      tables: true,
      devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" },
    });
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"] });
    expect(result.ok).toBe(true);
    expect((result.warnings as { code: string }[]).filter((warning) => warning.code.startsWith("TEST_") || warning.code === "TABLE_DEPS_MISSING")).toEqual([]);
    const file = "src/features/list-users/ui/list-users-table.test.tsx";
    expect((result.tables as { test?: string }[]).map((table) => table.test)).toEqual([file]);

    const test = read(dir, file);
    expect(test).toContain('import { listUsersTable } from "../model/list-users.table";');
    // Only what this table and this endpoint have is tested: no search, and no sortable column on screen.
    expect([...test.matchAll(/\n {2}it\("([^"]+)"/g)].map((match) => match[1])).toEqual([
      "shows a column per field and the rows the API returns",
      "asks the API for the next page",
      "sends a filter to the API",
      "deletes a row only after it is confirmed",
    ]);
    expect(test).toContain('expect(lastQuery().get("page")).toBe("1")');
    expect(test).toContain('expect(lastQuery().get("size")).toBe("20")');
    expect(test).toContain("const page = { items: rows, total: 43 };");

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Tests\s+4 passed \(4\)/);
    expect(first.status).toBe(0);

    // Teeth: take pagination away and the generated test must notice.
    const tablePath = path.join(dir, "src/features/list-users/model/list-users.table.ts");
    writeFileSync(tablePath, readFileSync(tablePath, "utf8").replace('{ name: "pagination" }', '{ name: "row-count" }'));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("asks the API for the next page");
  }, 120000);
});
