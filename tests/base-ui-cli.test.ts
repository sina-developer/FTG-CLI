import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { detectShadcnBase, inspectShadcn, planTableUi, requiredComponents, uiFile } from "../src/cli/project/shadcn";
import { CliError } from "../src/cli/util/output";
import { makeProject } from "./helpers";

// `--install-shadcn` runs the real shadcn CLI; here it writes the component files it was asked for.
const ran: string[][] = [];
vi.mock("../src/cli/project/shadcn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/cli/project/shadcn")>();
  return {
    ...actual,
    runShadcn: async (projectRoot: string, args: string[]) => {
      ran.push(args);
      for (const component of args.slice(1).filter((arg) => !arg.startsWith("-"))) {
        writeFileSync(path.join(projectRoot, "src/components/ui", `${component}.tsx`), stubComponent(component));
      }
      return 0;
    },
  };
});

const spec = "openapi/core-api.yaml";
const UI = "src/ftg/ftg.ui.ts";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");

/** What shadcn's base-nova style writes, as far as detection looks: the Base UI import and the exports. */
function stubComponent(component: string): string {
  if (component === "dropdown-menu") return 'import { Menu } from "@base-ui/react/menu";\nexport { DropdownMenuGroup, DropdownMenuLabel };\n';
  return `import { X } from "@base-ui/react/${component}";\nexport {};\n`;
}

function setStyle(dir: string, style: string | undefined) {
  const file = path.join(dir, "components.json");
  const config = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (style === undefined) delete config.style;
  else config.style = style;
  writeFileSync(file, JSON.stringify(config));
}

/** A project as `npx shadcn@latest init -d` leaves it today: base-nova style, @base-ui/react installed. */
function baseProject(options: { tables?: boolean; skipComponents?: string[] } = {}): string {
  const dir = makeProject({ ...options, devDependencies: {} });
  setStyle(dir, "base-nova");
  const pkg = JSON.parse(read(dir, "package.json")) as { dependencies: Record<string, string> };
  pkg.dependencies["@base-ui/react"] = "^1.9.0";
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
  for (const component of requiredComponents({ tables: options.tables })) {
    if (options.skipComponents?.includes(component)) continue;
    writeFileSync(path.join(dir, "src/components/ui", `${component}.tsx`), stubComponent(component));
  }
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

describe("which primitives the shadcn components are built on", () => {
  it("reads the style shadcn writes into components.json", () => {
    const dir = makeProject();
    setStyle(dir, "base-nova");
    expect(inspectShadcn(dir).base).toBe("base");
    setStyle(dir, "base-vega");
    expect(inspectShadcn(dir).base).toBe("base");
    setStyle(dir, "radix-nova");
    expect(inspectShadcn(dir).base).toBe("radix");
    // Styles from before the choice existed are Radix.
    setStyle(dir, "new-york");
    expect(inspectShadcn(dir).base).toBe("radix");
    setStyle(dir, "default");
    expect(inspectShadcn(dir).base).toBe("radix");
  });

  it("without a telling style, looks at the component files, then at the dependencies", () => {
    const dir = makeProject();
    const uiDir = path.join(dir, "src/components/ui");
    expect(detectShadcnBase(dir, {}, uiDir)).toBe("radix");
    writeFileSync(path.join(uiDir, "select.tsx"), 'import { Select as SelectPrimitive } from "@base-ui/react/select";\n');
    expect(detectShadcnBase(dir, {}, uiDir)).toBe("base");
    writeFileSync(path.join(uiDir, "select.tsx"), 'import { Select as SelectPrimitive } from "radix-ui";\n');
    expect(detectShadcnBase(dir, {}, uiDir)).toBe("radix");

    const other = makeProject({ shadcn: false });
    writeFileSync(path.join(other, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0", "@base-ui/react": "^1.9.0" } }));
    expect(detectShadcnBase(other, {})).toBe("base");
    writeFileSync(path.join(other, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0", "@base-ui/react": "^1.9.0", "radix-ui": "^1.4.0" } }));
    expect(detectShadcnBase(other, {})).toBe("radix");
  });
});

describe("ftg.ui.ts for Base UI", () => {
  it("leaves the Radix file exactly as before", () => {
    const radix = uiFile("@/components/ui", { tables: true });
    expect(radix).toBe(uiFile("@/components/ui", { tables: true }, "radix"));
    expect(radix).not.toContain("base-ui");
    expect(radix).toContain("  Select,\n");
    expect(radix).toContain("  DropdownMenuLabel,\n");
  });

  it("wraps only the components whose API differs, with the project's own components inside", () => {
    const file = uiFile("@/components/ui", { tables: true }, "base");
    expect(file).toContain('import { baseUi } from "ftg/base-ui";');
    for (const line of [
      "  Select: baseUi.Select(Select),",
      "  SelectItem: baseUi.SelectItem(SelectItem),",
      "  RadioGroup: baseUi.RadioGroup(RadioGroup),",
      "  Checkbox: baseUi.Checkbox(Checkbox),",
      "  DropdownMenuTrigger: baseUi.DropdownMenuTrigger(DropdownMenuTrigger),",
      "  DropdownMenuItem: baseUi.DropdownMenuItem(DropdownMenuItem),",
      "  DropdownMenuCheckboxItem: baseUi.DropdownMenuCheckboxItem(DropdownMenuCheckboxItem),",
      "  DropdownMenuLabel: baseUi.DropdownMenuLabel(DropdownMenuLabel, DropdownMenuGroup),",
      // Same API in both: passed through untouched.
      "  SelectTrigger,",
      "  Switch,",
      "  Tabs,",
      "  Dialog,",
    ]) {
      expect(file).toContain(line);
    }
    expect(file).toContain(
      'import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuGroup, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";',
    );
    expect(file).toContain("} satisfies FtgUiContract;");
  });

  it("is what ftg init writes in a Base UI project", async () => {
    const dir = baseProject();
    const result = await runInit({ cwd: dir });
    expect(result.shadcn).toMatchObject({ base: "base", missing: [] });
    expect(read(dir, UI)).toBe(uiFile("@/components/ui", {}, "base"));
    expect(read(dir, UI)).toContain("baseUi.Select(Select)");
  });

  it("gains the table parts, still adapted, when a table is generated", async () => {
    const dir = baseProject({ tables: true });
    await runInit({ cwd: dir });
    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
    expect(read(dir, UI)).toBe(uiFile("@/components/ui", { tables: true }, "base"));
  });

  it("says what to add, adapters included, when the file was edited by hand", () => {
    const plan = planTableUi("// mine\nexport const ui = {};\n", "@/components/ui", "base");
    expect(plan.action).toBe("manual");
    const lines = plan.action === "manual" ? plan.lines.join("\n") : "";
    expect(lines).toContain('import { baseUi } from "ftg/base-ui";');
    expect(lines).toContain("Checkbox: baseUi.Checkbox(Checkbox)");
    expect(lines).toContain("DropdownMenuGroup");
  });

  it("stops with the fix when dropdown-menu does not export the group the menu label needs", async () => {
    const dir = baseProject({ tables: true });
    writeFileSync(path.join(dir, "src/components/ui/dropdown-menu.tsx"), 'import { Menu } from "@base-ui/react/menu";\nexport { DropdownMenuLabel };\n');
    const failure = await problem(runInit({ cwd: dir, tables: true }));
    expect(failure).toMatchObject({ code: "BASE_UI_COMPONENT_INCOMPLETE", missing: ["DropdownMenuGroup (from dropdown-menu)"] });
    expect(failure.fix).toContain("npx shadcn@latest add dropdown-menu --overwrite --yes");
    expect(existsSync(path.join(dir, UI))).toBe(false);
  });

  it("stops with the fix when the components use the pre-release Base UI package", async () => {
    const dir = baseProject();
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0", "@base-ui-components/react": "1.0.0-beta.1" } }));
    const failure = await problem(runInit({ cwd: dir }));
    expect(failure.code).toBe("BASE_UI_OUTDATED");
    expect(failure.fix).toContain("--overwrite");
    expect(failure.fix).toContain("npx shadcn@latest init -b radix");
    expect(existsSync(path.join(dir, UI))).toBe(false);
  });
});

describe("installing what tables draw with", () => {
  it("ftg init --tables adds the table components along with the form ones", async () => {
    ran.length = 0;
    const dir = baseProject({ skipComponents: ["select"] });
    await runInit({ cwd: dir, tables: true, installShadcn: true });
    expect(ran).toEqual([["add", "select", "table", "checkbox", "dropdown-menu", "badge", "skeleton", "dialog", "--yes"]]);
    expect(read(dir, UI)).toBe(uiFile("@/components/ui", { tables: true }, "base"));
  });

  it("ftg generate table --install-shadcn adds the missing components instead of stopping", async () => {
    ran.length = 0;
    const dir = baseProject();
    await runInit({ cwd: dir });
    const failure = await problem(runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false }));
    expect(failure.code).toBe("UI_COMPONENTS_MISSING");
    expect(failure.fix).toContain("--install-shadcn");
    expect(ran).toEqual([]);

    await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false, installShadcn: true });
    expect(ran).toEqual([["add", "table", "checkbox", "dropdown-menu", "badge", "skeleton", "dialog", "--yes"]]);
    expect(existsSync(path.join(dir, "src/features/list-users/model/list-users.table.ts"))).toBe(true);
    expect(read(dir, UI)).toContain("baseUi.DropdownMenuTrigger(DropdownMenuTrigger)");
  });

  it("a later ftg init keeps the table parts in a project that has tables, without --tables", async () => {
    for (const dir of [makeProject({ tables: true }), baseProject({ tables: true })]) {
      await runInit({ cwd: dir });
      await runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], tests: false });
      const base = inspectShadcn(dir).base;
      // ftg.ui.ts is written once; removing it is how it gets rewritten.
      rmSync(path.join(dir, UI));
      await runInit({ cwd: dir });
      expect(read(dir, UI)).toBe(uiFile("@/components/ui", { tables: true }, base));
    }
  });

  it("does not run shadcn on a dry run", async () => {
    ran.length = 0;
    const dir = baseProject();
    await runInit({ cwd: dir });
    const failure = await problem(runGenerate({ cwd: dir, from: spec, operations: [], tables: ["listUsers"], installShadcn: true, dryRun: true }));
    expect(failure.code).toBe("UI_COMPONENTS_MISSING");
    expect(ran).toEqual([]);
  });
});
