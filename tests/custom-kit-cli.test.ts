import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/actions/doctor";
import { runGenerate } from "../src/cli/actions/generate";
import { runInit } from "../src/cli/actions/init";
import { customUiFile, planCustomTableUi } from "../src/cli/project/shadcn";
import { CliError } from "../src/cli/util/output";
import { tablePrimitives } from "../src/core/ui-contract";
import { makeProject } from "./helpers";

/** An app without shadcn/ui, with a src folder. */
function ownKitProject(): string {
  const dir = makeProject({ shadcn: false });
  mkdirSync(path.join(dir, "src"), { recursive: true });
  return dir;
}

const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");

async function problem(run: Promise<unknown>): Promise<CliError["problem"]> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return error.problem;
    throw error;
  }
  throw new Error("expected the command to fail");
}

describe("a project with its own UI kit", () => {
  it("is set up without shadcn/ui: ftg.ui.ts imports every primitive from the kit's module", async () => {
    const dir = ownKitProject();
    const result = await runInit({ cwd: dir, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    expect(result.ok).toBe(true);
    expect(result.kit).toBe("custom");
    expect(result.shadcn).toBeUndefined();
    expect(existsSync(path.join(dir, "components.json"))).toBe(false);
    expect(read(dir, "ftg.config.ts")).toContain('"custom"');
    const ui = read(dir, "src/ftg/ftg.ui.ts");
    expect(ui).toBe(customUiFile("@acme/ui/ftg"));
    expect(ui).toContain('} from "@acme/ui/ftg";');
    expect(ui).toContain("satisfies FtgUiContract");
    expect(ui).not.toContain("TableRow");
  });

  it("needs the module, as an import specifier", async () => {
    const dir = ownKitProject();
    expect(await problem(runInit({ cwd: dir, kit: "custom", skill: false }))).toMatchObject({ code: "MISSING_FLAG", flag: "ui" });
    expect(await problem(runInit({ cwd: dir, kit: "custom", ui: "./kit", skill: false }))).toMatchObject({ code: "INVALID_UI_MODULE" });
  });

  it("keeps the kit on a second init and refuses to switch it with a flag", async () => {
    const dir = ownKitProject();
    await runInit({ cwd: dir, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    expect((await runInit({ cwd: dir, skill: false })).kit).toBe("custom");
    expect(await problem(runInit({ cwd: dir, kit: "shadcn", skill: false }))).toMatchObject({ code: "KIT_CHANGE" });
  });

  it("generates tables without installing anything, and adds the table primitives to ftg.ui.ts", async () => {
    const dir = ownKitProject();
    await runInit({ cwd: dir, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    const result = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tests: false });
    expect(result.ok).toBe(true);
    const ui = read(dir, "src/ftg/ftg.ui.ts");
    expect(ui).toBe(customUiFile("@acme/ui/ftg", { tables: true }));
    for (const primitive of tablePrimitives) expect(ui).toContain(`  ${primitive},`);
  });

  it("leaves an edited ftg.ui.ts alone and says what to add", async () => {
    const dir = ownKitProject();
    await runInit({ cwd: dir, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    const file = path.join(dir, "src/ftg/ftg.ui.ts");
    const edited = read(dir, "src/ftg/ftg.ui.ts").replace("satisfies", "// edited\n  satisfies");
    writeFileSync(file, edited);
    const result = await runGenerate({ cwd: dir, from: "openapi/core-api.yaml", operations: [], tables: ["listUsers"], tests: false });
    expect(read(dir, "src/ftg/ftg.ui.ts")).toBe(edited);
    expect(JSON.stringify(result)).toContain("UI_KIT_INCOMPLETE");
    const plan = planCustomTableUi(edited, "@acme/ui/ftg");
    expect(plan.action).toBe("manual");
  });

  it("is not reported as a missing shadcn/ui by doctor", async () => {
    const dir = ownKitProject();
    await runInit({ cwd: dir, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    const result = await runDoctor({ cwd: dir });
    expect(JSON.stringify(result)).not.toContain("shadcn/ui is not set up");
  });
});

describe("where forms and tables import their model from", () => {
  it("is the model file by default, and the entity's public entry with entityImports: entry", async () => {
    const plain = ownKitProject();
    await runInit({ cwd: plain, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    await runGenerate({ cwd: plain, from: "openapi/core-api.yaml", operations: ["createUser"], tables: ["listUsers"], tests: false });
    expect(read(plain, "src/features/create-user/model/create-user.form.ts")).toContain('entities/user/model/user.model";');

    const entry = ownKitProject();
    await runInit({ cwd: entry, kit: "custom", ui: "@acme/ui/ftg", skill: false });
    const config = path.join(entry, "ftg.config.ts");
    writeFileSync(config, read(entry, "ftg.config.ts").replace("defineConfig({", 'defineConfig({\n  entityImports: "entry",'));
    await runGenerate({ cwd: entry, from: "openapi/core-api.yaml", operations: ["createUser"], tables: ["listUsers"], tests: false });
    expect(read(entry, "src/features/create-user/model/create-user.form.ts")).toMatch(/from "[^"]*entities\/user";/);
    expect(read(entry, "src/features/list-users/model/list-users.table.ts")).toMatch(/from "[^"]*entities\/user";/);
    // The entry exports what they import.
    expect(read(entry, "src/entities/user/index.ts")).toMatch(/export \{ userModel \}/);
  });
});
