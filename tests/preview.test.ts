import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { listPreviewable, openGallery, openPreview } from "../src/cli/actions/preview";
import { loadConfig } from "../src/cli/project/config";
import { buildFixtures, formModule, galleryMainModule, galleryModule, mainModule, PREVIEW, previewCss } from "../src/cli/preview/page";
import { findGlobalCss, previewAvailability, startPreview } from "../src/cli/preview/server";
import { CliError } from "../src/cli/util/output";
import { widgetMetas } from "../src/core";
import { exampleForm, makeProject, repoRoot } from "./helpers";

const spec = "openapi/core-api.yaml";
const scratch = path.join(repoRoot, ".tmp-preview");
const built = existsSync(path.join(repoRoot, "dist", "form.js"));

afterAll(() => {
  // Windows can hold a just-closed folder for a moment; leftovers are ignored by git and removed next run.
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});

/** A project that can resolve Vite (from this repo) and the package itself (linked to this repo's build). */
function previewProject(options: { tables?: boolean } = {}): string {
  const dir = makeProject({ inside: scratch, tables: options.tables });
  mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  symlinkSync(repoRoot, path.join(dir, "node_modules", "ftg"), "junction");
  writeFileSync(path.join(dir, "src", "index.css"), ":root { --brand: rebeccapurple; }\n");
  return dir;
}

describe("preview fixtures and page", () => {
  it("gives a create form choices and an edit form a record, the same values the tests use", async () => {
    const create = buildFixtures(await exampleForm("createUser"));
    expect(create.record).toBeUndefined();
    expect(create).toMatchObject({ params: {}, successStatus: 201, errorStatus: 422, errorField: "firstName" });
    expect(create.dataSources["country.options"]).toHaveLength(3);

    const update = buildFixtures(await exampleForm("updateUser"));
    expect(update).toMatchObject({ params: { id: "1" }, successStatus: 200 });
    expect(update.record).toMatchObject({ firstName: "Sara", version: 1, phone: null, country: { id: "00000000-0000-4000-8000-000000000001" } });
    // The record's own country is one of the choices, so the select shows it.
    expect(update.dataSources["country.options"]?.[0]?.value).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("serves a written form from its file and an unwritten one inline", async () => {
    const form = await exampleForm("createUser", "tabs");
    const fixtures = buildFixtures(form);
    const fromFile = formModule({ kind: "file", title: "create-user", form, importPath: "/src/features/create-user/model/create-user.form.ts" }, fixtures);
    expect(fromFile).toContain('import * as exported from "/src/features/create-user/model/create-user.form.ts";');
    const inline = formModule({ kind: "inline", title: "create-user · tabs", form }, fixtures);
    expect(inline).toContain('"type": "tabs"');
    expect(inline).toContain('export const title = "create-user · tabs";');
  });

  it("builds on the project's stylesheet and needs no JSX compiler", () => {
    expect(previewCss("/src/app/globals.css", "/abs/node_modules/ftg/dist")).toBe('@import "/src/app/globals.css";\n@source "/abs/node_modules/ftg/dist";\n');
    expect(previewCss(undefined, "/abs/dist")).toContain('@import "tailwindcss";');
    const main = mainModule({ ui: "/src/ftg/ftg.ui.ts", conventions: "/src/ftg/apis/core/conventions.ts" });
    expect(main).toContain('import { ui } from "/src/ftg/ftg.ui.ts";');
    expect(main).toContain('import conventions from "/src/ftg/apis/core/conventions.ts";');
    expect(main).not.toMatch(/<[A-Z][A-Za-z]*[\s/>]/);
  });
});

describe("where the preview can run", () => {
  it("needs Vite in the project and says how to get it", () => {
    const dir = makeProject();
    expect(previewAvailability(dir)).toMatchObject({ server: false, browser: false, fix: expect.stringContaining("npm i -D vite") });
  });

  it("starts without opening a browser over SSH, in CI or without a display", () => {
    const dir = previewProject();
    expect(previewAvailability(dir, {}, "win32")).toEqual({ server: true, browser: true });
    expect(previewAvailability(dir, { SSH_CONNECTION: "1.2.3.4 22" }, "linux")).toMatchObject({ server: true, browser: false });
    expect(previewAvailability(dir, { CI: "true" }, "win32")).toMatchObject({ server: true, browser: false });
    expect(previewAvailability(dir, {}, "linux")).toMatchObject({ server: true, browser: false });
    expect(previewAvailability(dir, { DISPLAY: ":0" }, "linux")).toEqual({ server: true, browser: true });
  });

  it("finds the stylesheet shadcn recorded, then the usual places", () => {
    const dir = makeProject();
    expect(findGlobalCss(dir)).toBeUndefined();
    mkdirSync(path.join(dir, "src/app"), { recursive: true });
    writeFileSync(path.join(dir, "src/app/globals.css"), "");
    expect(findGlobalCss(dir)).toBe("src/app/globals.css");
    mkdirSync(path.join(dir, "styles"));
    writeFileSync(path.join(dir, "styles/theme.css"), "");
    writeFileSync(path.join(dir, "components.json"), JSON.stringify({ tailwind: { css: "styles/theme.css" }, aliases: { ui: "@/components/ui" } }));
    expect(findGlobalCss(dir)).toBe("styles/theme.css");
  });
});

describe("ftg preview", () => {
  it("lists generated forms and refuses an unknown feature with the choices", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser", "updateUser"], tests: false });
    expect(listPreviewable(await loadConfig(dir)).map((entry) => [entry.feature, entry.operation])).toEqual([
      ["create-user", "createUser"],
      ["update-user", "updateUser"],
    ]);
    const error = await openPreview({ cwd: dir, feature: "nope" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).problem).toMatchObject({ code: "FEATURE_NOT_FOUND", fix: "Use one of: create-user, update-user." });
  });

  // Needs the built package, which the page loads the form engine from.
  it.skipIf(!built)("serves the form page from the project, and switches forms without a restart", async () => {
    const dir = previewProject();
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], tests: false });

    const { handle, target } = await openPreview({ cwd: dir, feature: "create-user", port: 4470 });
    try {
      expect(target).toMatchObject({ feature: "create-user", operation: "createUser" });
      expect(handle.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__ftg_preview$/);
      expect(handle.css).toBe("src/index.css");
      const origin = handle.url.replace(PREVIEW.page, "");
      const get = async (url: string) => {
        const response = await fetch(`${origin}${url}`);
        return { status: response.status, text: await response.text() };
      };

      const page = await get(PREVIEW.page);
      expect(page.status).toBe(200);
      expect(page.text).toContain("<title>ftg preview · create-user</title>");
      expect(page.text).toContain(`src="${PREVIEW.main}"`);
      // Vite processed the page: its client is injected, so edits reload it.
      expect(page.text).toContain("/@vite/client");

      const main = await get(PREVIEW.main);
      expect(main.status).toBe(200);
      expect(main.text).toContain("/src/ftg/ftg.ui.ts");

      const form = await get(PREVIEW.form);
      expect(form.text).toContain("/src/features/create-user/model/create-user.form.ts");
      // The project's real form file is served through the same server, alias and all.
      const real = await get("/src/features/create-user/model/create-user.form.ts");
      expect(real.status).toBe(200);
      expect(real.text).toContain("createUserForm");

      const css = await get(PREVIEW.css);
      expect(css.status).toBe(200);
      expect(css.text).toContain("rebeccapurple");

      // What the wizard does when another layout is tried: same server, new content.
      const loaded = await loadConfig(dir);
      const candidate = await exampleForm("createUser", "wizard");
      handle.update({ kind: "inline", title: "create-user · wizard", form: candidate });
      const updated = await get(PREVIEW.form);
      expect(updated.text).toContain("create-user · wizard");
      expect(updated.text).not.toContain("import * as exported");
      expect((await get(PREVIEW.page)).text).toContain("ftg preview · create-user · wizard");
      expect(loaded.projectRoot).toBe(dir);
    } finally {
      await handle.close();
    }

    // A second server after the first closed: the port is free again.
    const again = await startPreview(await loadConfig(dir), { kind: "inline", title: "x", form: await exampleForm("createUser") }, { port: 4470 });
    await again.close();
  }, 60000);

  it.skipIf(!built)("serves a table page with sample rows, and lists tables beside forms", async () => {
    const dir = previewProject({ tables: true });
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: ["createUser"], tables: ["listUsers"], tests: false });
    expect(listPreviewable(await loadConfig(dir)).map((entry) => [entry.feature, entry.kind, entry.file])).toEqual([
      ["create-user", "form", "src/features/create-user/model/create-user.form.ts"],
      ["list-users", "table", "src/features/list-users/model/list-users.table.ts"],
    ]);

    const { handle, target } = await openPreview({ cwd: dir, feature: "list-users", port: 4480 });
    try {
      expect(target).toMatchObject({ feature: "list-users", kind: "table", operation: "listUsers" });
      const origin = handle.url.replace(PREVIEW.page, "");
      const get = async (url: string) => {
        const response = await fetch(`${origin}${url}`);
        return { status: response.status, text: await response.text() };
      };
      expect((await get(PREVIEW.page)).text).toContain("<title>ftg preview · list-users</title>");
      // The table page has its own app: the table engine, a query client, URL state and the stand-in backend.
      const main = await get(PREVIEW.main);
      expect(main.status).toBe(200);
      for (const part of ["FtgTable", "createSampleApi", "QueryClientProvider", "NuqsAdapter", "/src/ftg/ftg.ui.ts"]) expect(main.text, part).toContain(part);
      const subject = await get(PREVIEW.form);
      expect(subject.text).toContain("/src/features/list-users/model/list-users.table.ts");
      const real = await get("/src/features/list-users/model/list-users.table.ts");
      expect(real.status).toBe(200);
      expect(real.text).toContain("listUsersTable");

      // Switching the same server to a form swaps the whole page app, not just the data.
      handle.update({ kind: "inline", title: "create-user", form: await exampleForm("createUser") });
      const formMain = await get(PREVIEW.main);
      expect(formMain.text).toContain("FtgForm");
      expect(formMain.text).not.toContain("createSampleApi");
    } finally {
      await handle.close();
    }
  }, 60000);

  it("builds the gallery page on the package's own component, and names the widgets only the app can draw", () => {
    const main = galleryMainModule({ ui: "/src/ftg/ftg.ui.ts" });
    for (const part of ['import { FtgGallery } from "ftg/gallery";', 'import { FtgProvider } from "ftg/form";', 'import { ui } from "/src/ftg/ftg.ui.ts";', "Persian texts", "h(FtgGallery)"]) expect(main, part).toContain(part);
    // Like the other preview apps, it needs no JSX compiler.
    expect(main).not.toMatch(/<[A-Z][A-Za-z]*[\s/>]/);
    expect(galleryModule({ kind: "gallery", title: "Input types", projectWidgets: ["acme-date"] })).toBe('export const title = "Input types";\nexport const projectWidgets = ["acme-date"];\n');
  });

  it.skipIf(!built)("serves the gallery of input types in a project that has generated nothing yet", async () => {
    const dir = previewProject();
    await runInit({ cwd: dir });
    expect(listPreviewable(await loadConfig(dir))).toEqual([]);

    const { handle, widgets, projectWidgets } = await openGallery({ cwd: dir, port: 4490 });
    try {
      expect(widgets.sort()).toEqual(widgetMetas.map((meta) => meta.name).sort());
      expect(projectWidgets).toEqual([]);
      const origin = handle.url.replace(PREVIEW.page, "");
      const get = async (url: string) => {
        const response = await fetch(`${origin}${url}`);
        return { status: response.status, text: await response.text() };
      };
      expect((await get(PREVIEW.page)).text).toContain("<title>ftg preview · Input types</title>");
      // Vite resolved the package's gallery entry from inside the project: the page can load it.
      const main = await get(PREVIEW.main);
      expect(main.status).toBe(200);
      expect(main.text).toContain("FtgGallery");
      expect(main.text).toMatch(/gallery\.js/);
      expect(main.text).toContain("/src/ftg/ftg.ui.ts");
      expect(main.text).not.toContain("FtgForm");
      expect((await get(PREVIEW.form)).text).toContain("export const projectWidgets = [];");
      expect((await get(PREVIEW.css)).text).toContain("rebeccapurple");

      // The same server can go on to show a form.
      handle.update({ kind: "inline", title: "create-user", form: await exampleForm("createUser") });
      expect((await get(PREVIEW.main)).text).toContain("FtgForm");
    } finally {
      await handle.close();
    }
  }, 60000);
});
