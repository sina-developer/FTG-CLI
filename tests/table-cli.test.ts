import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { equivalentCommand, runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildTableView, defaultFeatures, featureChoices, sketchTable } from "../src/cli/gen/table";
import { buildList, parseSortValue } from "../src/cli/openapi/list";
import { loadSpec } from "../src/cli/openapi/load";
import { CliError } from "../src/cli/util/output";
import { cellMetas, tableFeatureMetas } from "../src/core";
import { builtinCells } from "../src/table/cells";
import { builtinTableFeatures } from "../src/table-features/components";
import featureManifest from "../src/table-features/manifest.json";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const spec = "openapi/core-api.yaml";
const LIST = "src/features/list-users";
const TABLE = `${LIST}/model/list-users.table.ts`;
const API_GEN = `${LIST}/api/list-users.api.gen.ts`;
const SOURCE = "src/entities/user/model/user.source.json";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const actions = (result: Record<string, unknown>) => Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);

async function problem(run: Promise<unknown>): Promise<CliError["problem"] & { exitCode: number }> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return { ...error.problem, exitCode: error.exitCode };
    throw error;
  }
  throw new Error("expected the command to fail");
}

describe("reading a list endpoint", () => {
  it("understands the usual ways an API writes a sort value", () => {
    expect(parseSortValue("name")).toEqual({ field: "name", direction: "asc" });
    expect(parseSortValue("-createdAt")).toEqual({ field: "createdAt", direction: "desc" });
    expect(parseSortValue("name,desc")).toEqual({ field: "name", direction: "desc" });
    expect(parseSortValue("name:asc")).toEqual({ field: "name", direction: "asc" });
    expect(parseSortValue("+name")).toEqual({ field: "name", direction: "asc" });
  });

  it("takes paging, sorting, filters, rows and the delete endpoint from the spec", async () => {
    const ir = buildList(await loadSpec(exampleSpec, repoRoot), "listUsers", "core");
    expect(ir.query).toMatchObject({
      id: "listUsers",
      entity: "user",
      path: "/users",
      pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 0, maxSize: 100 },
      sort: { param: "sort", fields: { createdAt: { asc: "createdAt", desc: "-createdAt" } } },
      response: { schema: "UserPage", itemsPath: "items", totalPath: "total" },
      rowId: "id",
      remove: { operationId: "deleteUser", path: "/users/{id}" },
    });
    expect(ir.query.filters.status).toMatchObject({ type: "enum", field: "status" });
    expect(ir.query.search).toBeUndefined();
    expect(ir.model).toMatchObject({ entity: "user", schema: "User" });
    expect(ir.editable).toBe(true);
    expect(ir.warnings).toEqual([]);
  });

  it("refuses what is not a list, naming the fix", async () => {
    const loaded = await loadSpec(exampleSpec, repoRoot);
    expect(() => buildList(loaded, "createUser", "core")).toThrowError(/tables are generated from GET list endpoints/);
    expect(() => buildList(loaded, "getUser", "core")).toThrowError(/tables are generated from GET list endpoints/);
    expect(() => buildList(loaded, "nope", "core")).toThrowError(/The spec has no operation "nope"/);
  });
});

describe("choosing table features", () => {
  it("offers only what the endpoint can do, and says why not", async () => {
    const ir = buildList(await loadSpec(exampleSpec, repoRoot), "listUsers", "core");
    const choices = Object.fromEntries(featureChoices(ir).map((choice) => [choice.name, choice]));
    // This API has filters but no search parameter.
    expect(choices.search).toMatchObject({ default: false, unavailable: "the endpoint has no search parameter" });
    expect(choices.filters).toMatchObject({ default: true });
    // Searching one column needs a text filter for it, which this API does not have.
    expect(choices["column-search"]?.unavailable).toBe("the endpoint has no text filter for a single column");
    expect(defaultFeatures(ir)).toEqual(["filters", "view", "column-resize", "column-reorder", "column-pin", "row-selection", "bulk-actions", "pagination", "create"]);

    expect(() => buildTableView(ir, "list-users", ["search"])).toThrowError(/the endpoint has no search parameter/);
    expect(() => buildTableView(ir, "list-users", ["pagination", "virtual-scroll"])).toThrowError(/cannot be on together/);
    expect(() => buildTableView(ir, "list-users", ["sparkles"])).toThrowError(/Unknown table feature "sparkles"/);
  });

  it("builds columns, filters and row actions from the schema", async () => {
    const ir = buildList(await loadSpec(exampleSpec, repoRoot), "listUsers", "core");
    const view = buildTableView(ir, "list-users", defaultFeatures(ir));
    expect(view).toMatchObject({ exportName: "listUsersTable", apiExport: "listUsersApi", componentName: "ListUsersTable", componentFile: "list-users-table", pageSize: 20, pageSizes: [10, 20, 50, 100] });
    const byName = Object.fromEntries(view.columns.map((column) => [column.name, column]));
    expect(byName.email?.cell).toBe("email");
    expect(byName.status).toMatchObject({ cell: "badge", choices: [{ value: "active", label: { default: "Active" } }, { value: "suspended" }, { value: "archived" }] });
    expect(byName.birthDate?.cell).toBe("date");
    expect(byName.createdAt?.cell).toBe("datetime");
    expect(byName.salary?.cell).toBe("money");
    // A reference to another entity shows its name.
    expect(byName.country).toMatchObject({ cell: "text", path: "country.name", header: { default: "Country" } });
    // The row ID and the version are there, but hidden until asked for.
    expect(view.columns.filter((column) => column.hidden).map((column) => column.name)).toEqual(expect.arrayContaining(["id", "version"]));
    expect(view.filters).toEqual([expect.objectContaining({ name: "status", control: "select", label: { key: "user.filter.status", default: "Status" } })]);
    // The filter is the same enum as the column, so they share one set of labels.
    expect(view.filters[0]?.choices?.[0]?.label.key).toBe("user.enum.status.active");
    expect(view.rowActions).toEqual([
      expect.objectContaining({ id: "edit", kind: "navigate", to: "/users/{id}/edit" }),
      expect.objectContaining({ id: "delete", kind: "delete", destructive: true, bulk: true }),
    ]);
    // The example API sorts by "name", which no row has: said, not guessed.
    expect(codes(view.warnings)).toEqual(["SORT_FIELD_NOT_A_COLUMN"]);

    const sketch = sketchTable(view, "listUsers");
    expect(sketch).toContain("[ Status ▾ ]");
    expect(sketch).toContain("Rows per page [20 ▾]");
    expect(new Set(sketch.split("\n").map((line) => Array.from(line).length)).size).toBe(1);
    const scrolling = sketchTable(buildTableView(ir, "list-users", ["virtual-scroll", "row-count", "refresh"]), "listUsers");
    expect(scrolling).toContain("one long list");
    expect(scrolling).not.toContain("Rows per page");
  });
});

describe("ftg generate table", () => {
  it("puts the table and its api in a feature, and passes ftg validate", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    const dry = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], dryRun: true });
    expect(dry.ok).toBe(true);
    expect(existsSync(path.join(dir, LIST))).toBe(false);

    const result = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
    expect(result.ok).toBe(true);
    expect(result.command).toBe("generate table");
    expect(actions(result)).toMatchObject({
      "src/entities/user/model/user.model.gen.ts": "create",
      "src/entities/user/index.ts": "create",
      [API_GEN]: "create",
      [`${LIST}/api/list-users.api.ts`]: "create",
      [TABLE]: "create",
      [`${LIST}/ui/list-users-table.tsx`]: "create",
      [`${LIST}/index.ts`]: "create",
      // The UI kit injection is as ftg wrote it, so the table parts are added for you.
      "src/ftg/ftg.ui.ts": "overwrite",
      [SOURCE]: "create",
    });
    expect(result.validate).toMatchObject({ ok: true, errors: [] });
    expect(result.tables).toEqual([expect.objectContaining({ entity: "user", feature: "list-users", operation: "listUsers", file: TABLE, features: ["filters", "view", "column-resize", "column-reorder", "column-pin", "row-selection", "bulk-actions", "pagination", "create"] })]);

    const api = read(dir, API_GEN);
    expect(api).toContain("export const listUsersApiGen = defineQuery({");
    expect(api).toContain('pagination: { style: "page", pageParam: "page", sizeParam: "size", base: 0, maxSize: 100 }');
    expect(read(dir, `${LIST}/api/list-users.api.ts`)).toContain("export const listUsersApi = extendQuery(listUsersApiGen, {});");

    const table = read(dir, TABLE);
    expect(table).toContain('import { userModel } from "@/entities/user/model/user.model";');
    expect(table).toContain('import { listUsersApi } from "../api/list-users.api";');
    expect(table).toContain("model: userModel,\n  query: listUsersApi,");
    expect(table).toContain('{ name: "pagination" }');
    expect(table).toContain("change `to` to your app's route");
    expect(read(dir, `${LIST}/ui/list-users-table.tsx`)).toContain('export function ListUsersTable(props: Omit<FtgTableProps, "table">)');
    expect(read(dir, "src/ftg/ftg.ui.ts")).toContain('import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";');
    expect(JSON.parse(read(dir, "src/messages/en.json"))).toMatchObject({ "user.field.email": "Email", "user.filter.status": "Status", "user.list.empty": "No users found", "ftg.action.delete": "Delete" });

    const source = JSON.parse(read(dir, SOURCE));
    expect(source.operations.listUsers).toMatchObject({ kind: "list", feature: "list-users", table: TABLE, features: expect.arrayContaining(["pagination"]) });

    const validation = await runValidate({ cwd: dir });
    expect(validation.ok).toBe(true);
    expect(validation.checked).toEqual({ entities: 1, models: 1, operations: 1, forms: 0, tables: 1, access: 0, templates: 0 });
    // The table libraries are not in this bare fixture: said once, with the command.
    expect((result.warnings as { code: string; fix: string }[]).find((warning) => warning.code === "TABLE_DEPS_MISSING")?.fix).toBe("npm i @tanstack/react-table @tanstack/react-query nuqs");
  });

  it("takes the features you choose and remembers them", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tableFeatures: { "*": ["virtual-scroll", "row-count", "filters"] }, features: { listUsers: "users-list" }, tests: false });
    const file = "src/features/users-list/model/users-list.table.ts";
    const table = read(dir, file);
    // Registry order, whatever order they were given in.
    expect(table).toMatch(/\{ name: "filters" \},\s+\{ name: "virtual-scroll", options: \{ height: 560 \} \},\s+\{ name: "row-count" \}/);
    expect(table).toContain("pageSize: 100");
    expect(table).toContain("export const usersListTable");

    // Regenerating without flags keeps the folder and the features.
    const again = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
    expect(actions(again)[file]).toBe("unchanged");
    expect(existsSync(path.join(dir, LIST))).toBe(false);

    expect(await problem(runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tableFeatures: { listUsers: ["search"] }, tests: false }))).toMatchObject({ code: "TABLE_FEATURE_UNAVAILABLE", exitCode: 2 });
    expect(equivalentCommand({ from: spec, operations: ["createUser"], tables: ["listUsers"], layouts: { createUser: "tabs" }, tableFeatures: { listUsers: ["filters", "pagination"] }, features: { listUsers: "users-list", createUser: "create-user" } })).toBe(
      "ftg generate form --from openapi/core-api.yaml --operation createUser --layout tabs\nftg generate table --from openapi/core-api.yaml --operation listUsers --feature listUsers=users-list --features filters+pagination",
    );
  });

  it("shares one model with the forms of the same entity", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], tables: ["listUsers"], tests: false });
    expect(result.ok).toBe(true);
    expect((result.forms as unknown[]).length).toBe(2);
    expect((result.tables as unknown[]).length).toBe(1);
    const source = JSON.parse(read(dir, SOURCE));
    expect(Object.keys(source.operations)).toEqual(["createUser", "updateUser", "listUsers"]);
    expect((await runValidate({ cwd: dir })).checked).toEqual({ entities: 1, models: 1, operations: 3, forms: 2, tables: 1, access: 0, templates: 0 });

    // Adding a form later keeps the table recorded, and the other way round.
    const later = await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], tests: false });
    expect(actions(later)["src/entities/user/model/user.model.gen.ts"]).toBe("unchanged");
    expect(JSON.parse(read(dir, SOURCE)).operations.listUsers.table).toBe(TABLE);
  });

  it("stops with the command to run when the UI components are missing", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    const failure = await problem(runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"] }));
    expect(failure).toMatchObject({ code: "UI_COMPONENTS_MISSING", exitCode: 2, missing: ["table", "checkbox", "dropdown-menu", "badge", "skeleton", "dialog"] });
    expect(failure.fix).toContain("npx shadcn@latest add table checkbox dropdown-menu badge skeleton dialog");
    expect(existsSync(path.join(dir, LIST))).toBe(false);
  });

  it("leaves a hand-edited ftg.ui.ts alone and says what to add", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    const uiPath = path.join(dir, "src/ftg/ftg.ui.ts");
    writeFileSync(uiPath, readFileSync(uiPath, "utf8").replace("} satisfies FtgUiContract;", "  // my own addition\n} satisfies FtgUiContract;"));
    const result = await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
    expect(readFileSync(uiPath, "utf8")).not.toContain("TableRow");
    const warning = (result.warnings as { code: string; fix: string }[]).find((entry) => entry.code === "UI_KIT_INCOMPLETE");
    expect(warning?.fix).toContain('import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";');
    // Until it is fixed, validate says the tables cannot draw.
    expect(result.ok).toBe(false);
    expect(codes((result.validate as { errors: unknown }).errors)).toEqual(["UI_TABLE_PARTS_MISSING"]);
  });
});

describe("ftg validate on tables", () => {
  it("reports each problem with a fix", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
    const tablePath = path.join(dir, TABLE);
    writeFileSync(
      tablePath,
      readFileSync(tablePath, "utf8")
        .replace('cell: "email"', 'cell: "emial"')
        .replace('{ name: "pagination" }', '{ name: "pagination" },\n    { name: "virtual-scroll" },\n    { name: "search" },\n    { name: "sparkles" }')
        .replace('name: "lastName"', 'name: "lastNam"')
        .replace('control: "select"', 'control: "select", name: "state"'),
    );
    const result = await runValidate({ cwd: dir });
    expect(result.ok).toBe(false);
    expect(codes(result.errors).sort()).toEqual(["CELL_UNKNOWN", "COLUMN_UNKNOWN", "FILTER_UNKNOWN", "TABLE_FEATURE_CONFLICT", "TABLE_FEATURE_UNAVAILABLE", "TABLE_FEATURE_UNKNOWN"]);
    expect(result.errors.every((error) => typeof error.fix === "string" && error.fix.length > 0)).toBe(true);
  });

  it("warns when a paged table can only show its first page", async () => {
    const dir = makeProject({ tables: true });
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tableFeatures: { "*": ["filters", "bulk-actions"] }, tests: false });
    const result = await runValidate({ cwd: dir });
    expect(result.ok).toBe(true);
    expect(codes(result.warnings)).toEqual(expect.arrayContaining(["TABLE_FIRST_PAGE_ONLY", "TABLE_BULK_WITHOUT_SELECTION"]));
  });
});

describe("table registries", () => {
  // The same backward-compatibility gate as widgets: tables in projects list features and cells by name.
  it("never drops or renames a released table feature", () => {
    const current = Object.fromEntries(tableFeatureMetas.map((meta) => [meta.name, meta.since]));
    for (const [name, since] of Object.entries(featureManifest)) expect(current[name], `table feature "${name}" (released in ${since}) is missing`).toBe(since);
    expect(Object.keys(current).sort(), "add new table features to src/table-features/manifest.json").toEqual(Object.keys(featureManifest).sort());
  });

  it("has a component for every feature that draws and for every cell", () => {
    const drawing = tableFeatureMetas.filter((meta) => meta.slot !== "behavior").map((meta) => meta.name);
    expect(Object.keys(builtinTableFeatures).sort()).toEqual(drawing.sort());
    expect(Object.keys(builtinCells).sort()).toEqual(cellMetas.map((meta) => meta.name).sort());
    expect(cellMetas.map((meta) => meta.name)).toEqual(expect.arrayContaining(["text", "number", "money", "date", "datetime", "badge", "boolean", "email", "link"]));
    for (const meta of tableFeatureMetas) {
      expect(meta.title.length, meta.name).toBeGreaterThan(0);
      for (const other of meta.conflicts ?? []) expect(tableFeatureMetas.some((entry) => entry.name === other), `${meta.name} conflicts with unknown ${other}`).toBe(true);
    }
  });
});
