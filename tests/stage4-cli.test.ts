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
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const ledgerSpec = path.join(repoRoot, "examples", "ledger-api.yaml");
const scratch = path.join(repoRoot, ".tmp-stage4");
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
  cpSync(ledgerSpec, path.join(dir, "openapi", "ledger-api.yaml"));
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

const accounts = async () => buildList(await loadSpec(ledgerSpec, repoRoot), "listAccounts", "core");
const departments = async () => buildList(await loadSpec(ledgerSpec, repoRoot), "listDepartments", "core");
const users = async () => buildList(await loadSpec(exampleSpec, repoRoot), "listUsers", "core");

describe("what the endpoint allows", () => {
  it("offers the pivot only where the whole list is loaded, and batch editing only where a row can be saved", async () => {
    const choice = (ir: ReturnType<typeof buildList>, name: string) => featureChoices(ir).find((entry) => entry.name === name);
    expect(choice(await accounts(), "pivot")).toMatchObject({ default: false });
    expect(choice(await accounts(), "pivot")?.unavailable).toBeUndefined();
    expect(choice(await users(), "pivot")?.unavailable).toBe("the endpoint returns one page at a time, and a summary of a single page would be misleading");
    expect(choice(await users(), "batch-edit")?.unavailable).toBeUndefined();
    expect(choice(await accounts(), "batch-edit")?.unavailable).toBe("the API has no PUT or PATCH endpoint for one row");
  });

  it("refuses combinations that cannot work, and says why", async () => {
    const spec = await loadSpec(exampleSpec, repoRoot);
    const list = buildList(spec, "listUsers", "core");
    const both = () => buildTableView(list, "list-users", ["row-edit", "batch-edit"], editFor(spec, list, "core"));
    expect(both).toThrowError(/"row-edit" and "batch-edit" cannot be on together/);
    try {
      both();
    } catch (error) {
      expect((error as CliError).problem.fix).toContain("one row at a time with a pencil, or many rows at once with one save");
    }
    const ledger = await accounts();
    expect(() => buildTableView(ledger, "list-accounts", ["pivot", "tree"])).toThrowError(/cannot be on together/);
  });
});

describe("the generated table", () => {
  it("marks the columns a pivot can use, and warns when there are not two to pivot by", async () => {
    const view = buildTableView(await accounts(), "list-accounts", ["pivot", "pagination"]);
    expect(view.columns.filter((column) => column.groupable).map((column) => column.name)).toEqual(["type", "active"]);
    expect(view.columns.filter((column) => column.aggregate).map((column) => column.name)).toEqual(["balance", "entries"]);
    expect(view.warnings.map((warning) => warning.code)).toEqual([]);
    // With one choice column only, the pivot would have nothing across the top.
    const flat = await departments();
    flat.model = { ...flat.model, fields: Object.fromEntries(Object.entries(flat.model.fields).filter(([name]) => name !== "active")) };
    const oneWay = buildTableView(flat, "list-departments", ["pivot"]);
    expect(oneWay.warnings.map((warning) => warning.code)).toEqual(["PIVOT_NEEDS_TWO_COLUMNS"]);
  });

  it("describes the endpoint rows are saved through for batch editing, as it does for the pencil", async () => {
    const spec = await loadSpec(exampleSpec, repoRoot);
    const list = buildList(spec, "listUsers", "core");
    const view = buildTableView(list, "list-users", ["batch-edit", "pagination"], editFor(spec, list, "core"));
    expect(view.edit?.operation.id).toBe("updateUser");
    expect(view.features.map((feature) => feature.name)).toEqual(["batch-edit", "pagination"]);
    const sketch = sketchTable(view, "listUsers");
    expect(sketch).toContain("[ Edit rows ]");
    expect(sketch).toContain("reviewed and saved together");
    expect(sketchTable(buildTableView(await accounts(), "list-accounts", ["pivot"]), "listAccounts")).toContain("[ Pivot ]");
  });
});

describe("ftg generate table and ftg validate", () => {
  it("writes both features and passes validation", async () => {
    const dir = await project();
    const edited = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["batch-edit", "pagination"] }, tests: false });
    expect(edited.ok).toBe(true);
    const usersFile = read(dir, "src/features/list-users/model/list-users.table.ts");
    expect(usersFile).toContain('{ name: "batch-edit" }');
    expect(usersFile).toMatch(/\n  edit: \{\s+operation: listUsersEditApiGen,/);

    const pivoted = await runGenerate({ cwd: dir, from: "openapi/ledger-api.yaml", operations: [], tables: ["listAccounts"], tableFeatures: { listAccounts: ["pivot", "pagination"] }, tests: false });
    expect(pivoted.ok).toBe(true);
    expect(read(dir, "src/features/list-accounts/model/list-accounts.table.ts")).toContain('{ name: "pivot" }');
    expect((await runValidate({ cwd: dir })).ok).toBe(true);
  });

  it("refuses the pivot on a paged endpoint, with exit code 2", async () => {
    const dir = await project();
    const failure = await problem(runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["pivot"] }, tests: false }));
    expect(failure).toMatchObject({ code: "TABLE_FEATURE_UNAVAILABLE", exitCode: 2 });
    expect(failure.message).toContain("a summary of a single page would be misleading");
  });

  it("reports pivot options that point at nothing, and batch editing without its endpoint", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/ledger-api.yaml", operations: [], tables: ["listAccounts"], tableFeatures: { listAccounts: ["pivot", "pagination"] }, tests: false });
    const tablePath = path.join(dir, "src/features/list-accounts/model/list-accounts.table.ts");
    const original = readFileSync(tablePath, "utf8");
    const check = async (edit: (text: string) => string) => {
      writeFileSync(tablePath, edit(original));
      return runValidate({ cwd: dir });
    };

    const unknown = await check((text) => text.replace('{ name: "pivot" }', '{ name: "pivot", options: { rows: "name", columns: "type", value: "notes" } }'));
    expect(codes(unknown.errors)).toEqual(["TABLE_PIVOT_UNKNOWN", "TABLE_PIVOT_UNKNOWN"]);
    expect(unknown.errors.map((error) => error.message).join(" ")).toContain('"name", which is not a groupable column');

    const same = await check((text) => text.replace('{ name: "pivot" }', '{ name: "pivot", options: { rows: "type", columns: "type", value: "#count" } }'));
    expect(codes(same.errors)).toEqual(["TABLE_PIVOT_UNKNOWN"]);

    const good = await check((text) => text.replace('{ name: "pivot" }', '{ name: "pivot", options: { on: true, rows: "active", columns: "type", value: "#count" } }'));
    expect(good.ok).toBe(true);

    const noColumns = await check((text) => text.replace(/groupable: true/g, "groupable: false"));
    expect(noColumns.ok).toBe(true);
    expect(codes(noColumns.warnings)).toContain("TABLE_PIVOT_EMPTY");

    // Batch editing on a table that was never given the endpoint to save through.
    const unedited = await check((text) => text.replace('{ name: "pivot" }', '{ name: "batch-edit" }'));
    expect(codes(unedited.errors).sort()).toEqual(["TABLE_EDIT_MISSING", "TABLE_FEATURE_UNAVAILABLE"]);
    expect([...unknown.errors, ...same.errors, ...unedited.errors].every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
  });
});

describe("generated tests for stage 4", () => {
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

  it("pass for a table edited in a batch and for a pivot, and notice when the review step is skipped", async () => {
    const dir = await project({
      inside: scratch,
      devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" },
    });
    const edited = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["batch-edit", "pagination"] } });
    expect(edited.ok).toBe(true);
    const batchTest = read(dir, "src/features/list-users/ui/list-users-table.test.tsx");
    expect(titles(batchTest)).toContain("edits rows together, shows the changes for review, and sends each changed row to the API");
    expect(batchTest).toContain('await user.click(screen.getByRole("button", { name: "Edit rows" }));');

    const pivoted = await runGenerate({ cwd: dir, from: "openapi/ledger-api.yaml", operations: [], tables: ["listAccounts"], tableFeatures: { listAccounts: ["pivot", "pagination"] } });
    expect(pivoted.ok).toBe(true);
    const pivotTest = read(dir, "src/features/list-accounts/ui/list-accounts-table.test.tsx");
    expect(titles(pivotTest)).toContain("turns the list into a pivot and back");

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Test Files\s+2 passed \(2\)/);
    expect(first.status).toBe(0);

    // Teeth: a table that edits one row at a time has no "Edit rows" button, and the generated test must notice.
    const tablePath = path.join(dir, "src/features/list-users/model/list-users.table.ts");
    writeFileSync(tablePath, readFileSync(tablePath, "utf8").replace('{ name: "batch-edit" }', '{ name: "row-edit" }'));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("edits rows together, shows the changes for review");
  }, 180000);
});
