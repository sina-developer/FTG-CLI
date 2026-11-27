import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { buildFormTest } from "../src/cli/gen/tests";
import { buildResource, pickWidget } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { setProjectWidgets } from "../src/cli/project/widgets";
import type { FieldDef, FieldView } from "../src/core";
import { exampleSpec, makeProject, repoRoot } from "./helpers";

const eventsSpec = path.join(repoRoot, "examples", "events-api.yaml");
const scratch = path.join(repoRoot, ".tmp-widgets");
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const src = (file: string) => path.join(repoRoot, "src", file).replace(/\\/g, "/");
const field = (def: Partial<FieldDef>): FieldDef => ({ type: "string", required: false, ...def });
const CREATE_FORM = "src/features/create-workshop/model/create-workshop.form.ts";

afterAll(() => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});
// A project of one test must not decide which widgets the next one sees.
afterEach(() => setProjectWidgets([]));

async function workshop(operationId: "createWorkshop" | "updateWorkshop", options: Parameters<typeof buildResource>[4] = {}) {
  const ir = buildResource(await loadSpec(eventsSpec, repoRoot), "Workshop", [operationId], "core", options);
  const view = buildFormView(ir, operationId, findPreset("two-column")!);
  const views = Object.fromEntries(view.sections.flatMap((section) => section.fields).map((entry) => [entry.name, entry])) as Record<string, FieldView>;
  return { ir, view, views, operation: ir.operations[operationId]! };
}

async function project(options: Parameters<typeof makeProject>[0] = {}) {
  const dir = makeProject(options);
  cpSync(eventsSpec, path.join(dir, "openapi", "events-api.yaml"));
  await runInit({ cwd: dir });
  return dir;
}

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
  test: { include: ["src/**/*.test.tsx"], testTimeout: 30000 },
});
`,
  );
  const result = spawnSync(process.execPath, [path.join(repoRoot, "node_modules/vitest/vitest.mjs"), "run", "--root", dir], { encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`.replace(/\u001b\[[0-9;]*m/g, "") };
}

describe("which input a field gets", () => {
  it("follows the kind of field: its type, its format, its name, what it is a list of", () => {
    const pick = (def: Partial<FieldDef>, name = "value") => pickWidget(field(def), name).name;
    // Lists.
    expect(pick({ type: "array", items: field({ type: "enum", values: ["a", "b", "c"] }) })).toBe("checkbox-group");
    expect(pick({ type: "array", items: field({ type: "enum", values: ["a", "b", "c", "d", "e", "f"] }) })).toBe("multi-select");
    expect(pick({ type: "array", items: field({ type: "integer" }), relation: { readField: "roles", idKey: "id", many: true } }, "roleIds")).toBe("multi-select");
    expect(pick({ type: "array", items: field({}) })).toBe("tags");
    expect(pick({ type: "array", items: field({ type: "integer" }) })).toBe("tags");
    expect(pick({ type: "array", items: field({ type: "object", fields: {} }) })).toBe("line-items");
    // A map.
    expect(pick({ type: "object", additional: field({}) })).toBe("key-value");
    // Formats.
    expect(pick({ format: "time" })).toBe("time");
    expect(pick({ format: "month" })).toBe("month");
    expect(pick({ format: "duration" })).toBe("duration");
    expect(pick({ format: "uri" })).toBe("url");
    expect(pick({ format: "color" })).toBe("color");
    // Names.
    expect(pick({ type: "integer" }, "durationMinutes")).toBe("duration");
    expect(pick({ type: "number" }, "discountPercent")).toBe("percent");
    expect(pick({ type: "integer", maximum: 5 }, "rating")).toBe("rating");
    expect(pick({ type: "integer", maximum: 100 }, "rating")).toBe("number");
    expect(pick({}, "slug")).toBe("slug");
    expect(pick({ maxLength: 6 }, "otp")).toBe("otp");
    expect(pick({ maxLength: 7 }, "brandColor")).toBe("color");
    // An amount of money is never mistaken for a percentage or a length of time.
    expect(pick({ type: "integer", money: { unit: "minor", exponent: 2 } }, "discountPercent")).toBe("money");
    // The ones a form asks for by name are never picked on their own.
    for (const name of ["transfer-list", "segmented", "tree-select", "jalali-date", "slider", "stepper", "masked", "repeater"]) {
      expect(pickWidget(field({}), "x", undefined, {}).name, name).not.toBe(name);
    }
  });

  it("reads the example spec the way it is meant", async () => {
    const { views, operation } = await workshop("createWorkshop");
    expect(Object.fromEntries(Object.entries(views).map(([name, view]) => [name, view.widget]))).toEqual({
      title: "text",
      eventDate: "date",
      level: "radio",
      capacity: "number",
      accessCode: "text",
      categoryId: "select",
      slug: "slug",
      website: "url",
      color: "color",
      startTime: "time",
      billingMonth: "month",
      durationMinutes: "duration",
      leadTime: "duration",
      discountPercent: "percent",
      depositPercent: "percent",
      rating: "rating",
      channels: "checkbox-group",
      topics: "multi-select",
      keywords: "tags",
      speakerIds: "multi-select",
      labels: "key-value",
      countryId: "select",
      cityId: "select",
      contacts: "line-items",
    });
    // A number of minutes says so; a text duration needs no unit.
    expect(views.durationMinutes?.options).toEqual({ unit: "minutes" });
    expect(views.leadTime?.options).toBeUndefined();
    // A list of an enum gets its choices, with the labels the spec gives.
    expect(views.channels?.choices?.map((choice) => choice.label.default)).toEqual(["Email", "Text message", "App notification"]);
    expect(views.topics?.choices).toHaveLength(7);
    // A list of IDs is paired with the list of references it is read as.
    expect(operation.write.fields.speakerIds?.relation).toEqual({ readField: "speakers", idKey: "id", labelKey: "name", many: true });
    expect(views.speakerIds?.dataSource).toBe("speakers.options");
    // `x-depends-on`: the city's choices follow the country.
    expect(views.cityId?.dependsOn).toEqual(["countryId"]);
    expect(views.countryId?.dependsOn).toBeUndefined();
    // A map says what its values are, and takes the full row like a grid of lines.
    expect(operation.write.fields.labels?.additional).toMatchObject({ type: "string" });
    expect(views.labels?.span).toBe(2);
  });

  it("maps between what is read, what is typed and what is sent", async () => {
    const { operation } = await workshop("updateWorkshop");
    // A list of references is read as the list of their IDs.
    expect(operation.toForm).toContainEqual({ kind: "nestedIds", field: "speakerIds", from: "speakers", idKey: "id" });
    // A share that cannot go above 1 is a fraction on the wire and a percentage in the box.
    expect(operation.toForm).toContainEqual({ kind: "scale", field: "depositPercent", by: 100 });
    expect(operation.toWrite).toContainEqual({ kind: "scale", field: "depositPercent", by: 100 });
    // One that goes up to 100 is typed as it travels.
    expect(operation.toWrite.filter((step) => step.field === "discountPercent").map((step) => step.kind)).toEqual(["emptyToNull"]);
  });

  it("swaps the widget it picks for the one the project prefers", async () => {
    const options = { defaultWidgets: { date: "jalali-date", "multi-select": "transfer-list", url: "acme-link", slug: "rating" } };
    const ir = buildResource(await loadSpec(exampleSpec, repoRoot), "User", ["createUser"], "core", options);
    const user = buildFormView(ir, "createUser", findPreset("single")!);
    expect(user.sections.flatMap((section) => section.fields).find((entry) => entry.name === "birthDate")?.widget).toBe("jalali-date");

    const { views } = await workshop("createWorkshop", options);
    expect(views.topics?.widget).toBe("transfer-list");
    expect(views.speakerIds?.widget).toBe("transfer-list");
    // A widget of the project stands in for the built-in.
    expect(views.website?.widget).toBe("acme-link");
    // One that cannot hold the field is not swapped in: stars are for numbers, a slug is text.
    expect(views.slug?.widget).toBe("slug");
  });
});

describe("the tests generated for a form with these inputs", () => {
  it("work out a value for every kind of field", async () => {
    const { ir, view } = await workshop("createWorkshop");
    const test = buildFormTest(ir, "createWorkshop", view, "vitest", { conventions: "@/ftg/apis/core/conventions" });
    expect(test.warnings).toEqual([]);
    expect(test.content).not.toContain("it.todo");
    // 0.25 is typed into a percentage box of a fraction field: a quarter of a percent is sent.
    expect(test.content).toMatch(/const input = \{[\s\S]*?depositPercent: 0\.25,[\s\S]*?const expectedBody = \{[\s\S]*?depositPercent: 0\.0025,/);
    expect(test.content).toContain('speakerIds: [1],');
    expect(test.content).toContain('labels: { sample: "Sample" },');
    expect(test.content).toContain('"speakers.options": async () => [{ value: "1", label: "Option 1" }],');
  });

  it("pass when run: every input can be filled, and sends what the API expects", async () => {
    const dir = await project({ inside: scratch, devDependencies: { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*" } });
    const result = await runGenerate({ cwd: dir, from: "openapi/events-api.yaml", operations: ["createWorkshop", "updateWorkshop"] });
    expect(result.ok).toBe(true);
    expect((result.warnings as { code: string }[]).filter((warning) => warning.code.startsWith("TEST_"))).toEqual([]);
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual([]);

    const run = runGeneratedTests(dir);
    expect(run.output).toMatch(/Tests\s+9 passed \(9\)/);
    expect(run.status, run.output).toBe(0);
  }, 240_000);
});

describe("ftg validate and the new inputs", () => {
  it("reports a widget on a field it cannot hold, and one without the option it needs", async () => {
    const dir = await project();
    await runGenerate({ cwd: dir, from: "openapi/events-api.yaml", operations: ["createWorkshop"], tests: false });
    const formPath = path.join(dir, CREATE_FORM);
    const original = read(dir, CREATE_FORM);
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual([]);

    // Chips on a text field, and a masked input with no mask.
    writeFileSync(formPath, original.replace('widget: "text"', 'widget: "multi-select"').replace('widget: "slug"', 'widget: "masked"'));
    const broken = await runValidate({ cwd: dir });
    expect(codes(broken.errors)).toEqual(["WIDGET_TYPE_MISMATCH", "WIDGET_OPTION_MISSING"]);
    expect(broken.errors[0]).toMatchObject({ field: "title", widget: "multi-select" });
    expect(String(broken.errors[0]?.message)).toContain('cannot hold a field of type "string"');
    expect(String(broken.errors[0]?.fix)).toContain("masked");
    expect(broken.errors[1]).toMatchObject({ field: "slug", widget: "masked", option: "mask" });

    // With its mask, and cards in place of the grid, the form is fine again.
    writeFileSync(formPath, original.replace('widget: "slug"', 'widget: "masked", options: { mask: "AAAA-####" }').replace('widget: "line-items"', 'widget: "repeater"'));
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual([]);
  });

  it("checks defaultWidgets, and applies it to what is generated next", async () => {
    const dir = await project();
    const configPath = path.join(dir, "ftg.config.ts");
    const config = read(dir, "ftg.config.ts");
    writeFileSync(configPath, config.replace("registry:", 'defaultWidgets: { url: "nope", colour: "color" },\n  registry:'));
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual(["DEFAULT_WIDGET_UNKNOWN", "DEFAULT_WIDGET_UNKNOWN"]);

    writeFileSync(configPath, config.replace("registry:", 'defaultWidgets: { "multi-select": "transfer-list" },\n  registry:'));
    await runGenerate({ cwd: dir, from: "openapi/events-api.yaml", operations: ["createWorkshop"], tests: false });
    expect(read(dir, CREATE_FORM).match(/widget: "transfer-list"/g)).toHaveLength(2);
    expect(codes((await runValidate({ cwd: dir })).errors)).toEqual([]);
  });

  it("never lets a built-in take over a name the project already uses", async () => {
    const dir = await project();
    const configPath = path.join(dir, "ftg.config.ts");
    // The project had its own "tags" (a comma-separated text) and "rating" before ftg had any.
    writeFileSync(configPath, read(dir, "ftg.config.ts").replace("widgets: [], dataSources: []", 'widgets: ["tags", "rating", "select"], dataSources: []'));
    await runGenerate({ cwd: dir, from: "openapi/events-api.yaml", operations: ["createWorkshop"], tests: false });
    const form = read(dir, CREATE_FORM);
    // The generator does not hand its fields to the project's widgets: it does not know what they are for.
    expect(form).not.toMatch(/name: "keywords",\s*widget: "tags"/);
    expect(form).not.toMatch(/name: "rating",\s*widget: "rating"/);

    // The project's own use of the names (its "tags" on a text field) is not judged by the built-in's rules.
    writeFileSync(path.join(dir, CREATE_FORM), form.replace('widget: "text"', 'widget: "tags"'));
    const result = await runValidate({ cwd: dir });
    expect(codes(result.errors)).toEqual([]);
    const shared = (result.warnings as { code: string; widget?: string }[]).filter((warning) => warning.code.startsWith("WIDGET_"));
    expect(shared.map((warning) => [warning.code, warning.widget])).toEqual([
      ["WIDGET_SHADOWS_BUILTIN", "tags"],
      ["WIDGET_SHADOWS_BUILTIN", "rating"],
      // One of the first built-ins cannot be replaced, and the project is told its own is not in use.
      ["WIDGET_NAME_FIXED", "select"],
    ]);
  });
});
