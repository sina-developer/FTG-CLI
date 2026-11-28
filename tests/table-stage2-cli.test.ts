import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildTableView, featureChoices, sketchTable } from "../src/cli/gen/table";
import { buildList } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import { CliError } from "../src/cli/util/output";
import { detectTree } from "../src/table-features/tree/detect";
import { sampleRows, shapeTree } from "../src/testing";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const ledgerSpec = path.join(repoRoot, "examples", "ledger-api.yaml");
const spec = "openapi/ledger-api.yaml";
const scratch = path.join(repoRoot, ".tmp-stage2");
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
  it("offers tree rows only where rows hold children or name a parent", async () => {
    const choice = async (ir: ReturnType<typeof buildList>, name: string) => featureChoices(ir).find((entry) => entry.name === name);
    expect((await choice(await accounts(), "tree"))?.unavailable).toBeUndefined();
    expect((await choice(await departments(), "tree"))?.unavailable).toBeUndefined();
    expect((await choice(await users(), "tree"))?.unavailable).toBe("the rows have neither a list of children nor a field naming their parent, and the API has no endpoint for the rows under a row");
    expect(detectTree((await accounts()).model, "id")).toEqual({ children: "children" });
    expect(detectTree((await departments()).model, "id")).toEqual({ parent: "parentId" });
  });

  it("offers grouping only where the whole list is loaded", async () => {
    const grouping = (ir: ReturnType<typeof buildList>) => featureChoices(ir).find((entry) => entry.name === "grouping");
    expect(grouping(await accounts())?.unavailable).toBeUndefined();
    expect(grouping(await users())?.unavailable).toBe("the endpoint returns one page at a time, and groups of a single page would be misleading");
    // None of the new features is on unless asked for: existing tables come out as before.
    expect(featureChoices(await accounts()).filter((entry) => ["totals", "grouping", "tree", "row-expand"].includes(entry.name)).map((entry) => entry.default)).toEqual([false, false, false, false]);
  });

  it("refuses a tree that is also grouped, and says why", async () => {
    const ir = await accounts();
    expect(() => buildTableView(ir, "list-accounts", ["tree", "grouping"])).toThrowError(/"tree" and "grouping" cannot be on together/);
    try {
      buildTableView(ir, "list-accounts", ["tree", "grouping"]);
    } catch (error) {
      expect((error as CliError).problem.fix).toContain("A table either nests rows under their parents or groups them by a column.");
    }
  });
});

describe("the generated table", () => {
  it("adds up amounts and quantities, and groups by choices and yes/no", async () => {
    const view = buildTableView(await accounts(), "list-accounts", ["grouping", "totals", "row-expand", "pagination"]);
    const column = (name: string) => view.columns.find((entry) => entry.name === name);
    expect(column("balance")).toMatchObject({ cell: "money", aggregate: "sum" });
    expect(column("entries")).toMatchObject({ aggregate: "sum" });
    // A code or an ID is a number that is never added up; text is not a number at all.
    expect(column("name")?.aggregate).toBeUndefined();
    expect(column("type")).toMatchObject({ groupable: true });
    expect(column("active")).toMatchObject({ groupable: true });
    expect(column("name")?.groupable).toBeUndefined();
    // The list of children is where the tree comes from, not a column.
    expect(column("children")).toBeUndefined();
    expect(view.features.map((feature) => feature.name)).toEqual(["grouping", "row-expand", "pagination", "totals"]);
    expect(view.warnings.map((warning) => warning.code)).toEqual([]);

    // Without totals or grouping a column carries neither mark.
    const plain = buildTableView(await accounts(), "list-accounts", ["pagination"]);
    expect(plain.columns.some((entry) => entry.aggregate || entry.groupable)).toBe(false);
  });

  it("reads where the children are from the schema", async () => {
    const nested = buildTableView(await accounts(), "list-accounts", ["tree", "totals"]);
    expect(nested.features).toEqual([
      { name: "tree", options: { children: "children", expand: 1 } },
      // A parent account already holds the sum of its children.
      { name: "totals", options: { of: "roots" } },
    ]);
    const flat = buildTableView(await departments(), "list-departments", ["tree"]);
    expect(flat.features).toEqual([{ name: "tree", options: { parent: "parentId", expand: 1 } }]);
    expect(flat.columns.find((entry) => entry.name === "headcount")?.aggregate).toBeUndefined();
  });

  it("says when a feature would have nothing to show", async () => {
    const ir = await departments();
    ir.model = { ...ir.model, fields: { id: ir.model.fields.id!, name: ir.model.fields.name! } };
    const view = buildTableView(ir, "list-departments", ["totals", "grouping"]);
    expect(view.warnings.map((warning) => warning.code)).toEqual(["TOTALS_NO_COLUMN", "GROUPING_NO_COLUMN"]);
    expect(view.warnings.every((warning) => (warning.fix ?? "").length > 0)).toBe(true);
  });

  it("is sketched with its levels, details and totals", async () => {
    const view = buildTableView(await accounts(), "list-accounts", ["tree", "row-expand", "totals"]);
    const sketch = sketchTable(view, "listAccounts");
    expect(sketch).toContain("[ Expand all ]");
    expect(sketch).toContain("▾ ");
    expect(sketch).toContain("  ▸ ");
    expect(sketch).toContain("opens a row's details under it");
    expect(sketch).toMatch(/Total\s+/);
    expect(sketchTable(buildTableView(await accounts(), "list-accounts", ["grouping"]), "listAccounts")).toContain("[ Group by ▾ ]");
  });

  it("gets sample rows nested the way it reads them", async () => {
    const ir = await accounts();
    const roots = shapeTree(sampleRows(ir.model, 12), { children: "children" }, "id");
    expect(roots).toHaveLength(2);
    expect((roots[0]?.children as unknown[]).length).toBe(3);
    const named = shapeTree(sampleRows((await departments()).model, 12), { parent: "parentId" }, "id");
    expect(named).toHaveLength(12);
    expect(named.filter((row) => row.parentId === null)).toHaveLength(2);
    expect(named[1]?.parentId).toBe(named[0]?.id);
  });
});

describe("ftg generate table and ftg validate", () => {
  const TABLE = "src/features/list-accounts/model/list-accounts.table.ts";

  it("writes the options into the table file, and the result passes validation", async () => {
    const dir = await project();
    const result = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listAccounts", "listDepartments"], tableFeatures: { listAccounts: ["tree", "totals", "row-expand", "view"], listDepartments: ["grouping", "totals", "pagination"] }, tests: false });
    expect(result.ok).toBe(true);
    expect(result.validate).toMatchObject({ ok: true, errors: [] });
    const table = read(dir, TABLE);
    expect(table).toContain('{ name: "tree", options: { children: "children", expand: 1 } }');
    expect(table).toContain('{ name: "totals", options: { of: "roots" } }');
    expect(table).toContain('{ name: "row-expand" }');
    expect(table).toContain('aggregate: "sum"');
    // The department kind is a choice, so it can be grouped by.
    expect(read(dir, "src/features/list-departments/model/list-departments.table.ts")).toContain("groupable: true");
    expect(codes(result.warnings)).not.toContain("GROUPING_NO_COLUMN");
    expect((await runValidate({ cwd: dir })).ok).toBe(true);
  });

  it("refuses grouping on a paged endpoint, with exit code 2", async () => {
    const dir = await project();
    const failure = await problem(runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["grouping"] }, tests: false }));
    expect(failure).toMatchObject({ code: "TABLE_FEATURE_UNAVAILABLE", exitCode: 2 });
    expect(failure.message).toContain("groups of a single page would be misleading");
  });

  it("reports options that point at nothing, each with a fix", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listAccounts"], tableFeatures: { listAccounts: ["tree", "totals", "row-expand"] }, tests: false });
    const tablePath = path.join(dir, TABLE);
    const original = readFileSync(tablePath, "utf8");
    const check = async (edit: (text: string) => string) => {
      writeFileSync(tablePath, edit(original));
      return runValidate({ cwd: dir });
    };

    const noChildren = await check((text) => text.replace('children: "children"', 'children: "kids"'));
    expect(codes(noChildren.errors)).toEqual(["TABLE_TREE_SOURCE"]);
    expect(noChildren.errors[0]?.message).toContain('"kids", which is not a list field of account');

    const noSource = await check((text) => text.replace('{ name: "tree", options: { children: "children", expand: 1 } }', '{ name: "tree" }'));
    expect(codes(noSource.errors)).toEqual(["TABLE_TREE_SOURCE"]);

    const badColumns = await check((text) => text.replace('{ name: "row-expand" }', '{ name: "row-expand", options: { columns: ["notes", "nope"] } }').replace('expand: 1 }', 'expand: 1, column: "missing" }'));
    expect(codes(badColumns.errors).sort()).toEqual(["TABLE_DETAIL_COLUMN_UNKNOWN", "TABLE_TREE_COLUMN"]);

    const both = await check((text) => text.replace('{ name: "row-expand" }', '{ name: "row-expand" },\n    { name: "grouping", options: { by: "name" } }'));
    expect(codes(both.errors).sort()).toEqual(["TABLE_FEATURE_CONFLICT", "TABLE_GROUP_UNKNOWN"]);
    expect(both.errors.find((error) => error.code === "TABLE_FEATURE_CONFLICT")?.message).toContain("nests rows under their parents or groups them");

    const oddTotals = await check((text) => text.replace(/aggregate: "sum"/g, 'aggregate: "summ"'));
    expect(codes(oddTotals.errors)).toContain("TABLE_INVALID");

    const textSum = await check((text) => text.replace('name: "name", cell: "text",', 'name: "name", cell: "text", aggregate: "sum",'));
    expect(textSum.ok).toBe(true);
    expect(codes(textSum.warnings)).toContain("AGGREGATE_NOT_A_NUMBER");
    expect([...noChildren.errors, ...badColumns.errors, ...both.errors].every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
  });
});

describe("generated tests for the new features", () => {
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
  const titles = (text: string) => [...text.matchAll(/\n {2}it\("([^"]+)"/g)].map((match) => match[1]);

  it("pass for a tree with totals and details, and for a grouped list, and notice when grouping breaks", async () => {
    const dir = await project({
      inside: scratch,
      devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" },
    });
    const result = await runGenerate({
      cwd: dir,
      from: spec,
      operations: [],
      tables: ["listAccounts", "listDepartments"],
      tableFeatures: { listAccounts: ["tree", "totals", "row-expand"], listDepartments: ["grouping", "totals", "pagination"] },
    });
    expect(result.ok).toBe(true);
    const treeTest = read(dir, "src/features/list-accounts/ui/list-accounts-table.test.tsx");
    expect(titles(treeTest)).toEqual([
      "shows a column per field and the rows the API returns",
      "loads the list once and works on it in the browser",
      "nests rows under their parent, and closes a parent",
      "shows a totals row and says what it covers",
      "opens a row's details under it",
    ]);
    // One parent with three rows under it: four rows on screen.
    expect(treeTest).toContain("const shown = 4;");

    // The other table is flat and can be grouped.
    const groupTest = read(dir, "src/features/list-departments/ui/list-departments-table.test.tsx");
    expect(titles(groupTest)).toEqual(expect.arrayContaining(["shows a totals row and says what it covers", "groups the rows by a column, keeping every row"]));

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Test Files\s+2 passed \(2\)/);
    expect(first.status).toBe(0);

    // Teeth: take the groupable mark away, and the generated test must notice.
    const tablePath = path.join(dir, "src/features/list-departments/model/list-departments.table.ts");
    writeFileSync(tablePath, readFileSync(tablePath, "utf8").replace(/groupable: true/g, "groupable: false"));
    const broken = runGeneratedTests(dir);
    expect(broken.status).not.toBe(0);
    expect(broken.output).toContain("groups the rows by a column, keeping every row");
  }, 180000);
});
