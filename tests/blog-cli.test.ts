// What the generator and the setup commands do for a blog (examples/blog-api.yaml): a post
// with a category, an author and tags. The generator's half; blog.test.tsx is the runtime's.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hasViteConfig, runGenerate, vitestConfigFile } from "../src/cli/actions/generate";
import { nextCacheComponents, runInit, withStylesImport } from "../src/cli/actions/init";
import { runValidate } from "../src/cli/actions/validate";
import { buildFormView, dataSourceName } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { findOptionsEndpoint, optionsIndexFile, planOptions, readOptionsFile, registerBlock } from "../src/cli/gen/options";
import { buildResource, pickWidget } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { tailwindFor } from "../src/cli/preview/server";
import { commit, plan, waitForWriters } from "../src/cli/write";
import type { FieldDef } from "../src/core";
import { makeProject, repoRoot } from "./helpers";

const blogSpec = path.join(repoRoot, "examples", "blog-api.yaml");
const spec = "openapi/blog-api.yaml";
const scratch = path.join(repoRoot, ".tmp-blog");
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
const codes = (list: unknown) => (list as { code: string }[]).map((entry) => entry.code);
const src = (file: string) => path.join(repoRoot, "src", file).replace(/\\/g, "/");
const field = (def: Partial<FieldDef>): FieldDef => ({ type: "string", required: false, ...def });
const TEST_DEPS = { vitest: "*", jsdom: "*", "@testing-library/react": "*", "@testing-library/user-event": "*", msw: "*", "@tanstack/react-table": "*", "@tanstack/react-query": "*", nuqs: "*" };

afterAll(() => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // not worth failing a passing run
  }
});

async function project(options: Parameters<typeof makeProject>[0] = {}) {
  const dir = makeProject(options);
  cpSync(blogSpec, path.join(dir, "openapi", "blog-api.yaml"));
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

describe("which input a text field gets", () => {
  it("goes by what the text is before how long it may be", async () => {
    const pick = (def: Partial<FieldDef>, name = "value") => pickWidget(field(def), name).name;
    // A long web address is still a web address.
    expect(pick({ format: "uri", maxLength: 500 }, "coverImageUrl")).toBe("url");
    expect(pick({ format: "email", maxLength: 320 })).toBe("email");
    expect(pick({ format: "color", maxLength: 300 })).toBe("color");
    // Only plain text becomes a text area for being long.
    expect(pick({ maxLength: 500 }, "excerpt")).toBe("textarea");
    expect(pick({ maxLength: 255 })).toBe("text");

    const ir = buildResource(await loadSpec(blogSpec, repoRoot), "Post", ["createPost"], "core");
    const views = Object.fromEntries(buildFormView(ir, "createPost", findPreset("two-column")!).sections.flatMap((section) => section.fields).map((view) => [view.name, view]));
    expect(views.coverImageUrl?.widget).toBe("url");
    expect(views.excerpt?.widget).toBe("textarea");
    expect(views.slug?.widget).toBe("slug");
  });
});

describe("data sources", () => {
  it("are named by one rule: the field without its Id or Ids", () => {
    expect(dataSourceName("categoryId")).toBe("category.options");
    expect(dataSourceName("tagIds")).toBe("tag.options");
    expect(dataSourceName("parentCategoryId")).toBe("parentCategory.options");
  });

  it("are read from the list endpoint of the records a field points at", async () => {
    const loaded = await loadSpec(blogSpec, repoRoot);
    expect(findOptionsEndpoint(loaded, "category")).toBe("listCategories");
    expect(findOptionsEndpoint(loaded, "tag")).toBe("listTags");
    expect(findOptionsEndpoint(loaded, "reviewer")).toBeUndefined();

    const category = planOptions(loaded, "category.options", "core")!;
    expect(category).toMatchObject({ base: "category", entity: "category", exportName: "categoryOptions", fileName: "category.options.gen", warnings: [] });
    // The whole list in one answer: no page to ask for.
    expect(category.def).toEqual({ format: 1, name: "category.options", api: "core", entity: "category", operation: "listCategories", path: "/categories", itemsPath: "", value: "id", label: "name", description: "description" });

    const author = planOptions(loaded, "author.options", "core")!;
    // A paged endpoint is asked for its largest page, and the limit is said out loud.
    expect(author.def).toMatchObject({ path: "/authors", query: { page: 0, size: 50 }, itemsPath: "items" });
    expect(author.warnings).toEqual([expect.objectContaining({ code: "OPTIONS_FIRST_PAGE", operation: "listAuthors", message: expect.stringContaining("the first 50 of /authors") })]);

    expect(planOptions(loaded, "tag.options", "core")?.def).toMatchObject({ path: "/tags", itemsPath: "items" });
    expect(planOptions(loaded, "reviewer.options", "core")).toBeUndefined();
    expect(planOptions(loaded, "not-a-source", "core")).toBeUndefined();
  });

  it("print the list for the provider and the lines for what is left to write", () => {
    const index = optionsIndexFile([
      { exportName: "tagOptions", specifier: "@/entities/tag/api/tag.options.gen" },
      { exportName: "authorOptions", specifier: "@/entities/author/api/author.options.gen" },
    ]);
    expect(index).toContain('import { authorOptions } from "@/entities/author/api/author.options.gen";\nimport { tagOptions } from "@/entities/tag/api/tag.options.gen";');
    expect(index).toContain("export const options: OptionsDef[] = [authorOptions, tagOptions];");
    expect(registerBlock(["reviewer.options"], "src/ftg/registry/index.ts")).toBe(
      ['// src/ftg/registry/index.ts', "export const dataSources: Record<string, DataSource> = {", '  "reviewer.options": async () => [], // return [{ value, label }]', "};", '// ftg.config.ts → registry: { dataSources: ["reviewer.options"] }'].join("\n"),
    );
  });

  it("are written beside their entity when forms and tables are generated, and need no registration", async () => {
    const dir = await project({ tables: true });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createPost", "updatePost"], tables: ["listPosts"], tests: false });
    expect(result.ok).toBe(true);
    const files = Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));
    for (const file of ["src/entities/category/api/category.options.gen.ts", "src/entities/author/api/author.options.gen.ts", "src/entities/tag/api/tag.options.gen.ts", "src/ftg/options.gen.ts"]) expect(files[file], file).toBe("create");
    expect(result.dataSources).toEqual({
      generated: [
        { name: "author.options", operation: "listAuthors", file: "src/entities/author/api/author.options.gen.ts" },
        { name: "category.options", operation: "listCategories", file: "src/entities/category/api/category.options.gen.ts" },
        { name: "tag.options", operation: "listTags", file: "src/entities/tag/api/tag.options.gen.ts" },
      ],
      toRegister: ["reviewer.options"],
    });

    const category = read(dir, "src/entities/category/api/category.options.gen.ts");
    expect(category).toContain("// Generated by ftg from openapi/blog-api.yaml (listCategories).");
    expect(category).toContain("export const categoryOptions = defineOptions({");
    expect(readOptionsFile(path.join(dir, "src/entities/category/api/category.options.gen.ts"))).toEqual({ name: "category.options", exportName: "categoryOptions" });
    const index = read(dir, "src/ftg/options.gen.ts");
    expect(index).toContain('import { categoryOptions } from "@/entities/category/api/category.options.gen";');
    expect(index).toContain("export const options: OptionsDef[] = [authorOptions, categoryOptions, tagOptions];");

    // What is left for a person is said once, with the lines to paste.
    const warnings = result.warnings as { code: string; message: string; fix: string }[];
    expect(warnings.find((warning) => warning.code === "OPTIONS_NOT_WIRED")?.fix).toContain('import { options } from "@/ftg/options.gen" and pass <FtgProvider options={options}');
    const toRegister = warnings.find((warning) => warning.code === "DATA_SOURCES_TO_REGISTER")!;
    expect(toRegister.message).toContain("reviewer.options");
    expect(toRegister.fix).toContain('"reviewer.options": async () => [], // return [{ value, label }]');
    expect(codes(warnings)).toContain("OPTIONS_FIRST_PAGE");

    // Validate knows the generated ones: only the one without an endpoint is still missing.
    const validation = await runValidate({ cwd: dir });
    expect(validation.ok).toBe(true);
    const unregistered = (validation.warnings as { code: string; message: string }[]).filter((warning) => warning.code === "DATA_SOURCE_UNREGISTERED");
    expect(unregistered.length).toBeGreaterThan(0);
    expect(unregistered.every((warning) => warning.message.includes('"reviewer.options"'))).toBe(true);

    // The posts table: its filters use the same sources, and it has the New button.
    const table = read(dir, "src/features/list-posts/model/list-posts.table.ts");
    expect(table).toContain('{\n      name: "categoryId",\n      control: "select",\n      label: { key: "post.filter.categoryId", default: "Category" },\n      dataSource: "category.options",\n    }');
    expect(table).toContain('{ name: "create", options: { to: "/posts/new" } }');
    expect(table).toMatch(/name: "tags",\s+cell: "list",/);
    expect(read(dir, "src/features/list-posts/api/list-posts.api.gen.ts")).toContain('create: { operationId: "createPost", path: "/posts" }');

    // A second run has nothing new to announce, and rebuilds the same list.
    const again = await runGenerate({ cwd: dir, from: spec, operations: ["createPost"], tests: false });
    expect(codes(again.warnings)).not.toContain("OPTIONS_NOT_WIRED");
    expect(read(dir, "src/ftg/options.gen.ts")).toBe(index);
    // A source the project registered itself is no longer asked for.
    const config = path.join(dir, "ftg.config.ts");
    writeFileSync(config, readFileSync(config, "utf8").replace("dataSources: []", 'dataSources: ["reviewer.options"]'));
    const registered = await runGenerate({ cwd: dir, from: spec, operations: ["createPost"], tests: false });
    expect(codes(registered.warnings)).not.toContain("DATA_SOURCES_TO_REGISTER");
    expect(codes((await runValidate({ cwd: dir })).warnings)).not.toContain("DATA_SOURCE_UNREGISTERED");
  }, 60000);
});

describe("generated tests", () => {
  it("get a Vitest config when the project has none, once", async () => {
    const dir = await project({ devDependencies: { vitest: "*" } });
    expect(hasViteConfig(dir)).toBe(false);
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createPost"] });
    const files = Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));
    expect(files["vitest.config.mts"]).toBe("create");
    const config = read(dir, "vitest.config.mts");
    expect(config).toBe(vitestConfigFile(dir).replace(/\r\n/g, "\n"));
    expect(config).toContain('environment: "jsdom"');
    expect(config).toContain('"@": path.join(root, "src"),');
    expect(config).toContain('esbuild: { jsx: "automatic" }');
    // It is the project's from then on.
    writeFileSync(path.join(dir, "vitest.config.mts"), `${config}// ours\n`);
    const again = await runGenerate({ cwd: dir, from: spec, operations: ["createPost"] });
    expect((again.files as { path: string }[]).some((file) => file.path === "vitest.config.mts")).toBe(false);
    expect(read(dir, "vitest.config.mts")).toContain("// ours");

    // A project that already has a Vite config keeps running its tests through that.
    const other = await project({ devDependencies: { vitest: "*" } });
    writeFileSync(path.join(other, "vite.config.ts"), "export default {};\n");
    const kept = await runGenerate({ cwd: other, from: spec, operations: ["createPost"] });
    expect((kept.files as { path: string }[]).some((file) => file.path === "vitest.config.mts")).toBe(false);
  }, 60000);

  it("still pass after a column is hidden in the table file", async () => {
    const dir = makeProject({ inside: scratch, tables: true, devDependencies: TEST_DEPS });
    cpSync(blogSpec, path.join(dir, "openapi", "blog-api.yaml"));
    await runInit({ cwd: dir });
    const result = await runGenerate({ cwd: dir, from: spec, operations: ["createPost", "updatePost"], tables: ["listPosts"] });
    expect(result.ok).toBe(true);
    const test = read(dir, "src/features/list-posts/ui/list-posts-table.test.tsx");
    // The columns are read from the table file when the test runs, not copied into the test.
    expect(test).toContain("const visible = table.columns.filter((column) => !column.hidden);");
    expect(test).not.toMatch(/columnHeader\("title"\)\.textContent\)\.toMatch/);
    expect(test).toContain('(isShown("title") ? it : it.skip)("sorts through the API"');

    const first = runGeneratedTests(dir);
    expect(first.output).toMatch(/Test Files\s+3 passed \(3\)/);
    expect(first.status).toBe(0);

    // Hide the column the tests looked at: the title, which is also the one that sorts.
    const tablePath = path.join(dir, "src/features/list-posts/model/list-posts.table.ts");
    const table = readFileSync(tablePath, "utf8");
    const hidden = table.replace(/(name: "title",\s+cell: "text",)/, "$1 hidden: true,");
    expect(hidden).not.toBe(table);
    writeFileSync(tablePath, hidden);
    const after = runGeneratedTests(dir);
    expect(after.output).toMatch(/Test Files\s+3 passed \(3\)/);
    expect(after.output).toMatch(/1 skipped/);
    expect(after.status).toBe(0);
  }, 240000);
});

describe("ftg init", () => {
  it("adds the styles line to the global stylesheet, once", async () => {
    expect(withStylesImport('@import "tailwindcss";\n@import "tw-animate-css";\n\n:root { --radius: 0.5rem; }\n')).toBe(
      '@import "tailwindcss";\n/* Lets Tailwind see the classes the ftg form and table engines use. */\n@import "ftg/styles.css";\n@import "tw-animate-css";\n\n:root { --radius: 0.5rem; }\n',
    );
    expect(withStylesImport("@import 'tailwindcss';\r\nbody {}\r\n")).toBe("@import 'tailwindcss';\r\n/* Lets Tailwind see the classes the ftg form and table engines use. */\r\n@import \"ftg/styles.css\";\r\nbody {}\r\n");
    // Already there, in either form, or not a Tailwind 4 stylesheet: left alone.
    expect(withStylesImport('@import "tailwindcss";\n@import "ftg/styles.css";\n')).toBeUndefined();
    expect(withStylesImport('@import "tailwindcss";\n@source "../node_modules/ftg/dist";\n')).toBeUndefined();
    expect(withStylesImport("@tailwind base;\n@tailwind utilities;\n")).toBeUndefined();

    const dir = makeProject();
    mkdirSync(path.join(dir, "src", "app"), { recursive: true });
    writeFileSync(path.join(dir, "src", "app", "globals.css"), '@import "tailwindcss";\n\nbody { margin: 0; }\n');
    const result = await runInit({ cwd: dir });
    expect(Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]))["src/app/globals.css"]).toBe("overwrite");
    expect(read(dir, "src/app/globals.css")).toBe('@import "tailwindcss";\n/* Lets Tailwind see the classes the ftg form and table engines use. */\n@import "ftg/styles.css";\n\nbody { margin: 0; }\n');
    expect((result.nextSteps as string[]).some((step) => step.includes("Let Tailwind see"))).toBe(false);
    const again = await runInit({ cwd: dir });
    expect((again.files as { path: string }[]).some((file) => file.path === "src/app/globals.css")).toBe(false);
    expect(read(dir, "src/app/globals.css").match(/ftg\/styles\.css/g)).toHaveLength(1);

    // No stylesheet to add it to: one instruction, the same line the README gives.
    const bare = makeProject();
    const told = (await runInit({ cwd: bare })).nextSteps as string[];
    expect(told.filter((step) => step.includes("Let Tailwind see"))).toEqual([expect.stringContaining('`@import "ftg/styles.css";` after `@import "tailwindcss";`')]);
    expect(told.join("\n")).not.toContain("@source");
  });

  it("says what a Next.js app needs, and what cacheComponents changes", async () => {
    const dir = makeProject();
    const pkg = path.join(dir, "package.json");
    writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(pkg, "utf8")), dependencies: { react: "^19.0.0", next: "^16.0.0" } }));
    expect(nextCacheComponents(dir)).toBe(false);
    const plain = (await runInit({ cwd: dir })).nextSteps as string[];
    expect(plain.some((step) => step.startsWith("Next.js: forms and tables are Client Components"))).toBe(true);

    writeFileSync(path.join(dir, "next.config.ts"), 'import type { NextConfig } from "next";\nconst nextConfig: NextConfig = {\n  cacheComponents: true,\n};\nexport default nextConfig;\n');
    expect(nextCacheComponents(dir)).toBe(true);
    const cached = (await runInit({ cwd: dir })).nextSteps as string[];
    const step = cached.find((entry) => entry.startsWith("Next.js with cacheComponents"));
    expect(step).toContain("under <Suspense>");
    expect(step).toContain("must not export `dynamic`");

    // Not a Next.js app: nothing about it.
    expect(((await runInit({ cwd: makeProject() })).nextSteps as string[]).some((entry) => entry.includes("Next.js"))).toBe(false);
  });
});

describe("the preview's Tailwind", () => {
  const fakePackage = (dir: string, name: string, body: string) => {
    const folder = path.join(dir, "node_modules", ...name.split("/"));
    mkdirSync(folder, { recursive: true });
    // As these packages are published: an ES module only `import` can reach.
    writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name, type: "module", exports: { ".": { types: "./index.d.mts", import: "./index.mjs" } } }));
    writeFileSync(path.join(folder, "index.mjs"), body);
  };

  it("uses the project's PostCSS config when that runs Tailwind", async () => {
    const dir = makeProject();
    writeFileSync(path.join(dir, "postcss.config.mjs"), 'export default { plugins: { "@tailwindcss/postcss": {} } };\n');
    expect(await tailwindFor(dir)).toEqual({ setup: "postcss-config" });
  });

  it("loads Tailwind's own plugin when the project builds Tailwind some other way, and says so when it cannot", async () => {
    const none = makeProject();
    expect(await tailwindFor(none)).toEqual({ setup: "none" });
    // A PostCSS config that does not mention Tailwind does not count.
    writeFileSync(path.join(none, "postcss.config.mjs"), "export default { plugins: { autoprefixer: {} } };\n");
    expect((await tailwindFor(none)).setup).toBe("none");

    const postcss = makeProject();
    fakePackage(postcss, "@tailwindcss/postcss", 'export default function tailwind() { return { postcssPlugin: "fake-tailwind" }; }\n');
    expect(await tailwindFor(postcss)).toEqual({ setup: "postcss-plugin", postcss: { plugins: [{ postcssPlugin: "fake-tailwind" }] } });

    // The Vite plugin is preferred: the preview is a Vite server.
    fakePackage(postcss, "@tailwindcss/vite", 'export default function tailwind() { return [{ name: "fake-tailwind-vite" }]; }\n');
    expect(await tailwindFor(postcss)).toEqual({ setup: "vite-plugin", plugins: [{ name: "fake-tailwind-vite" }] });
  });
});

describe("two ftg commands at once", () => {
  it("a reader waits for a writer to finish, and a writer cleans up after itself", async () => {
    const dir = makeProject();
    const lock = path.join(dir, "node_modules", ".cache", "ftg", "writing.lock");
    // Nobody is writing.
    expect(await waitForWriters(dir, 200)).toBe(true);

    // Someone is: the reader waits, and gives up saying so.
    mkdirSync(path.dirname(lock), { recursive: true });
    writeFileSync(lock, "123\n");
    const started = Date.now();
    expect(await waitForWriters(dir, 300)).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);

    // The writer finishes while the reader waits.
    setTimeout(() => rmSync(lock), 150);
    expect(await waitForWriters(dir, 5000)).toBe(true);

    // A marker left by a run that died is ignored.
    writeFileSync(lock, "123\n");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect(await waitForWriters(dir, 200)).toBe(true);
    rmSync(lock);

    // Writing leaves no marker behind, also when a file cannot be written.
    const file = path.join(dir, "src", "one.ts");
    await commit(await plan([{ path: file, rel: "src/one.ts", content: "export {};\n", kind: "generated" }]));
    expect(existsSync(file)).toBe(true);
    expect(existsSync(lock)).toBe(false);
    const blocked = path.join(dir, "src", "one.ts", "inside.ts");
    await expect(commit(await plan([{ path: blocked, rel: "src/one.ts/inside.ts", content: "", kind: "generated" }]))).rejects.toThrow();
    expect(existsSync(lock)).toBe(false);
  });
});

describe("installing the package", () => {
  it("builds itself when it is installed from git", () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { scripts: Record<string, string>; files: string[]; devDependencies: Record<string, string> };
    // npm runs `prepare` after installing a git dependency (with its devDependencies), so `dist` exists without being committed.
    expect(pkg.scripts.prepare).toBe("tsup");
    expect(pkg.devDependencies.tsup).toBeDefined();
    expect(pkg.files).toContain("dist");
  });
});
