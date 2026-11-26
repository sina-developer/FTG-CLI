import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeProject } from "./helpers";

// The wizard is driven through a scripted stand-in for the terminal prompts: each prompt
// takes the next queued answer, and everything shown to the user is recorded.
const script = vi.hoisted(() => ({
  answers: [] as unknown[],
  asked: [] as { type: string; message: string; placeholder?: string; options?: { value: unknown; label?: string; hint?: string }[] }[],
  notes: [] as { title?: string; body: string }[],
  logs: [] as string[],
  /** Whether a live preview can run, and what the wizard asked it to show. */
  live: { server: false, browser: false },
  shown: [] as string[],
  opened: [] as string[],
  closed: 0,
}));

vi.mock("@clack/prompts", () => {
  const next = (type: string) => async (options: { message: string; placeholder?: string; options?: { value: unknown; label?: string }[]; validate?: (value: string) => string | undefined }) => {
    script.asked.push({ type, message: options.message, placeholder: options.placeholder, options: options.options, ...("initialValues" in options ? { initialValues: (options as { initialValues?: unknown }).initialValues } : {}) } as never);
    if (script.answers.length === 0) throw new Error(`No scripted answer for: ${options.message}`);
    const value = script.answers.shift();
    const problem = typeof value === "string" ? options.validate?.(value) : undefined;
    if (problem) throw new Error(`Rejected "${String(value)}": ${problem}`);
    return value;
  };
  const log = (text: string) => void script.logs.push(text);
  return {
    intro: log,
    outro: log,
    cancel: log,
    note: (body: string, title?: string) => void script.notes.push({ title, body }),
    log: { info: log, success: log, warn: log, error: log, step: log, message: log },
    isCancel: () => false,
    select: next("select"),
    text: next("text"),
    confirm: next("confirm"),
    autocompleteMultiselect: next("multiselect"),
    multiselect: next("features"),
  };
});

vi.mock("../src/cli/preview/server", () => ({
  previewAvailability: () => ({ ...script.live }),
  openBrowser: (url: string) => void script.opened.push(url),
  startPreview: async (_loaded: unknown, source: { title: string }) => {
    script.shown.push(`start:${source.title}`);
    return {
      url: "http://127.0.0.1:4400/__ftg_preview",
      css: "src/index.css",
      update: (next: { title: string }) => void script.shown.push(`update:${next.title}`),
      close: async () => void (script.closed += 1),
    };
  },
}));

import { runCreate } from "../src/cli/commands/create";

beforeEach(() => {
  script.answers = [];
  script.asked = [];
  script.notes = [];
  script.logs = [];
  script.live = { server: false, browser: false };
  script.shown = [];
  script.opened = [];
  script.closed = 0;
});

const messages = () => script.asked.map((entry) => entry.message);

describe("ftg create", () => {
  it("first run: asks for the wiring folder once, then spec, endpoints, a feature and a layout, and ends validated", async () => {
    const dir = makeProject();
    script.answers = [
      "src/ftg", // where to keep files
      "form", // what to generate
      "openapi/core-api.yaml", // spec, found by scanning
      ["createUser"], // endpoints
      "", // feature folder: accept the suggestion
      "tabs", // layout
      "no", // preview: try another
      "two-column",
      "yes", // use it
    ];
    const exit = await runCreate({ cwd: dir });
    expect(exit).toBe(0);
    expect(script.answers).toEqual([]);

    // The spec picker lists what it found and ends with the free-form option.
    const picker = script.asked.find((entry) => entry.message === "Which OpenAPI file?");
    expect(picker?.options?.map((option) => option.label)).toEqual(["openapi/core-api.yaml", "Other path or URL…"]);
    // Endpoints are labeled by resource, and only form endpoints are offered.
    const endpoints = script.asked.find((entry) => entry.type === "multiselect");
    expect(endpoints?.options?.map((option) => option.label)).toEqual(["User · POST /users", "User · PUT /users/{id}"]);
    expect(endpoints?.options?.[0]?.hint).toBe("create form · createUser");

    // The form goes into its own feature, suggested from the operation name.
    const feature = script.asked.find((entry) => entry.message.startsWith("Feature folder for createUser?"));
    expect(feature).toMatchObject({ message: "Feature folder for createUser? (src/features/<name>)", placeholder: "create-user" });

    // Each layout choice was previewed as a sketch.
    const previews = script.notes.filter((note) => note.title === "Preview (sketch)");
    expect(previews).toHaveLength(2);
    expect(previews[0]?.body).toContain("[ Main information ]");
    expect(previews[1]?.body).toContain("First name *");

    expect(readFileSync(path.join(dir, "src/features/create-user/model/create-user.form.ts"), "utf8")).toContain('preset: "two-column"');
    expect(existsSync(path.join(dir, "src/entities/user/model/user.model.gen.ts"))).toBe(true);
    expect(script.logs.some((line) => line.includes("ftg validate passed"))).toBe(true);
    expect(script.logs.some((line) => line.includes("create-user.form.ts"))).toBe(true);
    // It ends with the command that does the same without questions.
    expect(script.notes.at(-1)?.body).toBe("ftg generate form --from openapi/core-api.yaml --operation createUser --layout two-column");
  });

  it("second run: reuses the folders, remembers the spec and the feature, and asks before touching a hand-edited form", async () => {
    const dir = makeProject();
    script.answers = ["src/ftg", "form", "openapi/core-api.yaml", ["createUser"], "register-user", "two-column", "yes"];
    await runCreate({ cwd: dir });
    expect(script.notes.at(-1)?.body).toBe("ftg generate form --from openapi/core-api.yaml --operation createUser --feature createUser=register-user --layout two-column");

    const formPath = path.join(dir, "src/features/register-user/model/register-user.form.ts");
    writeFileSync(formPath, readFileSync(formPath, "utf8").replace('"First name"', '"Given name"'));

    script.asked = [];
    script.notes = [];
    script.answers = [
      "form",
      "openapi/core-api.yaml",
      ["createUser", "updateUser"],
      "", // createUser: keep the feature it already lives in
      "single",
      "yes",
      "", // updateUser: accept the suggestion
      "wizard",
      "yes",
      "diff", // look first
      "keep", // then keep mine
      false, // not for all
    ];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);

    expect(messages().some((message) => message.startsWith("Folder for ftg"))).toBe(false);
    // The feature chosen last time is the suggestion now.
    expect(script.asked.filter((entry) => entry.message.startsWith("Feature folder for")).map((entry) => entry.placeholder)).toEqual(["register-user", "update-user"]);
    const picker = script.asked.find((entry) => entry.message === "Which OpenAPI file?");
    expect(picker?.options?.[0]).toMatchObject({ value: "openapi/core-api.yaml", hint: "used last time" });

    const conflict = script.asked.filter((entry) => entry.message.includes("was edited by hand"));
    expect(conflict).toHaveLength(2);
    expect(conflict[0]?.options?.map((option) => option.label)).toEqual(["Keep mine", "Replace", "Show diff", "Write as .new"]);
    expect(script.notes.some((note) => note.body.includes("Given name"))).toBe(true);

    expect(readFileSync(formPath, "utf8")).toContain("Given name");
    expect(existsSync(path.join(dir, "src/features/update-user/model/update-user.form.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "src/features/create-user"))).toBe(false);
    expect(script.logs.some((line) => line.includes("Kept your version of"))).toBe(true);
  });

  it("accepts a dragged path with quotes when the spec is somewhere unusual", async () => {
    const dir = makeProject();
    const odd = path.join(dir, "back end", "api.yaml");
    const { mkdirSync, renameSync } = await import("node:fs");
    mkdirSync(path.dirname(odd));
    renameSync(path.join(dir, "openapi", "core-api.yaml"), odd);

    script.answers = ["src/ftg", "form", `& '${odd}'`, ["createUser"], "", "single", "yes"];
    expect(await runCreate({ cwd: dir })).toBe(0);
    // Nothing was found by scanning, so it went straight to the typed path.
    expect(messages()).not.toContain("Which OpenAPI file?");
    const source = JSON.parse(readFileSync(path.join(dir, "src/entities/user/model/user.source.json"), "utf8"));
    expect(source.spec.source).toBe("back end/api.yaml");
    expect(script.notes.at(-1)?.body).toContain('--from "back end/api.yaml"');
  });

  it("offers the live preview where it can run, and keeps it in step with the layout being tried", async () => {
    const dir = makeProject();
    script.live = { server: true, browser: true };
    script.answers = [
      "src/ftg",
      "form",
      "openapi/core-api.yaml",
      ["createUser"],
      "",
      "tabs",
      "live", // open it
      "no", // then try another layout
      "wizard",
      "yes",
    ];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);

    const confirms = script.asked.filter((entry) => entry.message === "Use this layout?").map((entry) => entry.options?.map((option) => option.label));
    // Offered until it is open; after that the open page just follows along.
    expect(confirms).toEqual([
      ["Yes, use it", "No, try another", "Open live preview"],
      ["Yes, use it", "No, try another"],
      ["Yes, use it", "No, try another"],
    ]);
    expect(script.shown).toEqual(["start:create-user · tabs", "update:create-user · wizard"]);
    // The layout question says the live preview comes next, until it is open.
    expect(script.asked.filter((entry) => entry.message.startsWith("Layout for createUser?")).map((entry) => entry.message.includes("can open it live"))).toEqual([true, false]);
    expect(script.opened).toEqual(["http://127.0.0.1:4400/__ftg_preview"]);
    expect(script.logs.some((line) => line.includes("Live preview updated: http://127.0.0.1:4400/__ftg_preview"))).toBe(true);
    // The server stops before files are written, and the sketch was still shown each time.
    expect(script.closed).toBe(1);
    expect(script.notes.filter((note) => note.title === "Preview (sketch)")).toHaveLength(2);
    expect(readFileSync(path.join(dir, "src/features/create-user/model/create-user.form.ts"), "utf8")).toContain('preset: "wizard"');
  });

  it("offers the live preview for a table, adding the table components to ftg.ui.ts first", async () => {
    const dir = makeProject({ tables: true });
    script.live = { server: true, browser: true };
    script.answers = ["src/ftg", "table", "openapi/core-api.yaml", ["listUsers"], "", ["filters", "view", "pagination"], "live", false, ["filters", "pagination"], true];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);

    const confirms = script.asked.filter((entry) => entry.message === "Use these features?").map((entry) => entry.options?.map((option) => option.label));
    expect(confirms).toEqual([
      ["Yes, use them", "No, change them", "Open live preview"],
      ["Yes, use them", "No, change them"],
      ["Yes, use them", "No, change them"],
    ]);
    // Opened once, then kept in step with the features being tried.
    expect(script.shown).toEqual(["start:list-users", "update:list-users"]);
    expect(script.opened).toEqual(["http://127.0.0.1:4400/__ftg_preview"]);
    expect(script.closed).toBe(1);
    // The page draws with ftg.ui.ts, so the table parts were added when the preview was asked for.
    expect(script.logs.some((line) => line.includes("Added the table components to src/ftg/ftg.ui.ts"))).toBe(true);
    expect(readFileSync(path.join(dir, "src/ftg/ftg.ui.ts"), "utf8")).toContain("TableRow");
    expect(readFileSync(path.join(dir, "src/features/list-users/model/list-users.table.ts"), "utf8")).toContain('features: [{ name: "filters" }, { name: "pagination" }]');
  });

  it("does not open a browser where there is none, and never offers the preview without Vite", async () => {
    const remote = makeProject();
    script.live = { server: true, browser: false };
    script.answers = ["src/ftg", "form", "openapi/core-api.yaml", ["createUser"], "", "single", "live", "yes"];
    expect(await runCreate({ cwd: remote })).toBe(0);
    expect(script.opened).toEqual([]);
    expect(script.logs.some((line) => line.includes("Live preview: http://127.0.0.1:4400/__ftg_preview"))).toBe(true);

    const plain = makeProject();
    script.live = { server: false, browser: false };
    script.asked = [];
    script.answers = ["src/ftg", "form", "openapi/core-api.yaml", ["createUser"], "", "single", "yes"];
    expect(await runCreate({ cwd: plain })).toBe(0);
    expect(script.asked.find((entry) => entry.message === "Use this layout?")?.options?.map((option) => option.label)).toEqual(["Yes, use it", "No, try another"]);
  });

  it("generates a table: endpoint, feature folder, then the features it should offer", async () => {
    const dir = makeProject({ tables: true });
    script.answers = [
      "src/ftg",
      "table",
      "openapi/core-api.yaml",
      ["listUsers"],
      "", // feature folder: accept list-users
      ["filters", "pagination", "virtual-scroll"], // a table either pages or scrolls: asked again
      ["filters", "view", "refresh", "row-selection", "pagination"],
      false, // looked at the sketch, change them
      ["filters", "view", "pagination"],
      true,
    ];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);

    // Only list endpoints are offered when tables are asked for.
    const endpoints = script.asked.find((entry) => entry.type === "multiselect");
    expect(endpoints?.options?.map((option) => [option.label, option.hint])).toEqual([["User · GET /users", "table · listUsers"]]);

    const pickers = script.asked.filter((entry) => entry.type === "features");
    expect(pickers).toHaveLength(3);
    const options = Object.fromEntries((pickers[0]?.options ?? []).map((option) => [option.value, option as { label?: string; hint?: string; disabled?: boolean }]));
    expect(options.pagination).toMatchObject({ label: "Footer · Pagination", disabled: false });
    expect(options["column-resize"]?.label).toBe("Columns · Resize columns");
    // The example API has no search parameter: shown, with the reason, but not selectable.
    expect(options.search).toMatchObject({ disabled: true, hint: "not available: the endpoint has no search parameter" });
    expect(script.logs.some((line) => line.includes('"virtual-scroll" and "pagination" cannot be on together') || line.includes('"pagination" and "virtual-scroll" cannot be on together'))).toBe(true);

    const sketches = script.notes.filter((note) => note.title === "Preview (sketch)");
    expect(sketches).toHaveLength(2);
    expect(sketches[0]?.body).toContain("[ Refresh ]");
    expect(sketches[1]?.body).not.toContain("[ Refresh ]");

    const table = readFileSync(path.join(dir, "src/features/list-users/model/list-users.table.ts"), "utf8");
    expect(table).toContain('features: [{ name: "filters" }, { name: "view" }, { name: "pagination" }]');
    expect(script.logs.some((line) => line.includes("ftg validate passed"))).toBe(true);
    expect(script.notes.at(-1)?.body).toBe("ftg generate table --from openapi/core-api.yaml --operation listUsers --features filters+view+pagination");

    // Next time the same choices are the starting point.
    script.asked = [];
    script.answers = ["table", "openapi/core-api.yaml", ["listUsers"], "", ["filters", "view", "pagination"], true];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect((script.asked.find((entry) => entry.type === "features") as { initialValues?: string[] } | undefined)?.initialValues).toEqual(["filters", "view", "pagination"]);
  });

  it("offers forms and tables in one list when both are wanted", async () => {
    const dir = makeProject({ tables: true });
    script.answers = ["src/ftg", "both", "openapi/core-api.yaml", ["createUser", "listUsers"], "", "single", "yes", "", ["filters", "pagination"], true];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.answers).toEqual([]);
    const endpoints = script.asked.find((entry) => entry.type === "multiselect");
    expect(endpoints?.options?.map((option) => option.hint)).toEqual(["create form · createUser", "edit form · updateUser", "table · listUsers"]);
    expect(existsSync(path.join(dir, "src/features/create-user/model/create-user.form.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "src/features/list-users/model/list-users.table.ts"))).toBe(true);
    // One line per kind, each runnable on its own.
    expect(script.notes.at(-1)?.body.split("\n")).toEqual([
      "ftg generate form --from openapi/core-api.yaml --operation createUser --layout single",
      "ftg generate table --from openapi/core-api.yaml --operation listUsers --features filters+pagination",
    ]);
  });

  it("stops before anything is written when the table components are declined", async () => {
    const dir = makeProject();
    script.answers = ["src/ftg", "table", "openapi/core-api.yaml", ["listUsers"], false];
    await expect(runCreate({ cwd: dir })).rejects.toMatchObject({ problem: { code: "SHADCN_REQUIRED" } });
    expect(script.notes.some((note) => note.title === "Missing components" && note.body.includes("table, checkbox, dropdown-menu, badge, skeleton, dialog"))).toBe(true);
    expect(existsSync(path.join(dir, "src/features"))).toBe(false);
  });

  it("in a monorepo, asks which app the forms are for", async () => {
    // A workspace root with no React of its own, and one app inside it.
    const { mkdirSync, mkdtempSync, renameSync } = await import("node:fs");
    const os = await import("node:os");
    const dir = mkdtempSync(path.join(os.tmpdir(), "ftg-mono-"));
    const app = path.join(dir, "apps", "web");
    mkdirSync(path.join(dir, "apps"));
    renameSync(makeProject(), app);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "mono", private: true }));
    writeFileSync(path.join(dir, "pnpm-workspace.yaml"), ["packages:", "  - apps/*", ""].join("\n"));

    script.answers = ["apps/web", "src/ftg", "form", "openapi/core-api.yaml", ["createUser"], "", "single", "yes"];
    expect(await runCreate({ cwd: dir })).toBe(0);
    expect(script.asked[0]?.message).toContain("Which app are the forms for?");
    expect(existsSync(path.join(app, "src/features/create-user/model/create-user.form.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "ftg.config.ts"))).toBe(false);
  });
});
