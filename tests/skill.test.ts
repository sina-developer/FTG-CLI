import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runInit } from "../src/cli/actions/init";
import { runSkill, skillFiles, skillSource } from "../src/cli/actions/skill";
import { layoutPresets } from "../src/cli/gen/layouts";
import { hashText } from "../src/cli/openapi/load";
import { CliError } from "../src/cli/util/output";
import { cellMetas, FTG_VERSION, tableFeatureMetas, widgetMetas } from "../src/core";
import { makeProject, repoRoot } from "./helpers";

const DIR = ".claude/skills/ftg";
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), "utf8");
const actions = (result: Record<string, unknown>) => Object.fromEntries((result.files as { path: string; action: string }[]).map((file) => [file.path, file.action]));

async function problem(run: Promise<unknown>): Promise<CliError["problem"] & { exitCode: number }> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return { ...error.problem, exitCode: error.exitCode };
    throw error;
  }
  throw new Error("expected the command to fail");
}

const files = skillFiles();
const text = (rel: string) => files.find((file) => file.rel === rel)?.content ?? "";
const everything = files.map((file) => file.content).join("\n");

describe("the skill the package ships", () => {
  it("is a skill an assistant can load: a name, a description that says when to use it, and a body it can read in one go", () => {
    const skill = text("SKILL.md");
    const frontmatter = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(skill);
    expect(frontmatter?.[1]).toBe("ftg");
    const description = frontmatter?.[2] ?? "";
    // The description is all an assistant sees before deciding to load the skill.
    expect(description.length).toBeGreaterThan(120);
    expect(description.length).toBeLessThanOrEqual(1024);
    for (const trigger of ["ftg.config.ts", "form", "table", "OpenAPI"]) expect(description).toContain(trigger);
    expect(skill.split("\n").length).toBeLessThan(200);
    expect(skill).toContain(`Written for ftg ${FTG_VERSION}.`);
    expect(JSON.parse(read(repoRoot, "package.json")).files).toContain("skill");
  });

  it("links only to files it brings along", () => {
    expect(files.map((file) => file.rel)).toEqual(["SKILL.md", "reference/cli.md", "reference/forms.md", "reference/permissions.md", "reference/tables.md", "reference/templates.md", "reference/wiring.md"]);
    for (const file of files) {
      const folder = path.posix.dirname(file.rel);
      for (const match of file.content.matchAll(/\]\(([^)#]+\.md)\)/g)) {
        const target = path.posix.normalize(path.posix.join(folder, match[1] as string));
        expect(files.some((entry) => entry.rel === target), `${file.rel} links to ${match[1]}`).toBe(true);
      }
    }
  });

  it("names everything the package has, so a new feature, widget or cell cannot be left out of it", () => {
    const tables = text("reference/tables.md");
    for (const meta of tableFeatureMetas) expect(tables, `table feature ${meta.name}`).toContain(`\`${meta.name}\``);
    const cli = text("reference/cli.md");
    for (const meta of tableFeatureMetas) expect(cli, `table feature ${meta.name} in the commands`).toContain(`\`${meta.name}\``);
    const forms = text("reference/forms.md");
    for (const meta of widgetMetas) expect(forms, `widget ${meta.name}`).toContain(`\`${meta.name}\``);
    for (const meta of cellMetas) expect(tables, `cell ${meta.name}`).toContain(`\`${meta.name}\``);
    for (const preset of layoutPresets) expect(forms, `layout ${preset.name}`).toContain(`\`${preset.name}\``);
  });

  it("only tells an assistant to use commands and flags the CLI really has", () => {
    // Line endings follow the checkout (CRLF on Windows with autocrlf); the patterns below are written for LF.
    const cliSource = read(repoRoot, "src/cli/index.ts").replace(/\r\n/g, "\n");
    const commands = /subCommands: \{ ([^}]+) \},\n\}\);\n\nvoid runMain/.exec(cliSource)?.[1]?.split(", ") ?? [];
    expect(commands).toEqual(["init", "create", "generate", "validate", "preview", "access", "template", "skill", "doctor", "api"]);
    for (const command of commands) expect(everything, `command ${command}`).toMatch(new RegExp(`ftg ${command}\\b`));

    const known = new Set([...cliSource.matchAll(/"?([a-z][a-z-]*)"?: \{ type: "(?:string|boolean)"/g)].map((match) => match[1] as string));
    const used = new Set([...everything.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((match) => match[1] as string));
    for (const flag of used) {
      const name = flag.startsWith("no-") && known.has(flag.slice(3)) ? flag.slice(3) : flag;
      expect(known.has(name), `--${flag} is in the skill but not a flag of the CLI`).toBe(true);
    }
    // And the ones an assistant cannot do without are there.
    for (const flag of ["json", "dry-run", "on-conflict", "from", "operation", "features", "layout"]) expect(used.has(flag)).toBe(true);
  });

  it("says the things an assistant must not get wrong", () => {
    const skill = text("SKILL.md");
    expect(skill).toContain("Never edit a `*.gen.ts` file");
    expect(skill).toContain("ftg validate --json");
    expect(skill).toMatch(/Exit codes: `0` ok, `1` validation failed, `2` wrong usage/);
    expect(text("reference/permissions.md")).toContain("They are not security");
    expect(text("reference/forms.md")).toContain("`PATCH` sends only what the user changed");
  });
});

describe("ftg skill", () => {
  it("installs the skill into the project, records what it wrote, and is quiet when run again", async () => {
    const dir = makeProject();
    const dry = await runSkill({ cwd: dir, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(existsSync(path.join(dir, DIR))).toBe(false);

    const first = await runSkill({ cwd: dir });
    expect(first).toMatchObject({ ok: true, command: "skill", dir: DIR, version: FTG_VERSION, agents: null });
    expect(actions(first)).toEqual({
      [`${DIR}/SKILL.md`]: "create",
      [`${DIR}/reference/cli.md`]: "create",
      [`${DIR}/reference/forms.md`]: "create",
      [`${DIR}/reference/permissions.md`]: "create",
      [`${DIR}/reference/tables.md`]: "create",
      [`${DIR}/reference/templates.md`]: "create",
      [`${DIR}/reference/wiring.md`]: "create",
      [`${DIR}/.ftg-skill.json`]: "create",
    });
    expect(read(dir, `${DIR}/SKILL.md`)).toMatch(/^---\nname: ftg\n/);
    expect(read(dir, `${DIR}/SKILL.md`)).toBe(text("SKILL.md"));
    const manifest = JSON.parse(read(dir, `${DIR}/.ftg-skill.json`));
    expect(manifest.version).toBe(FTG_VERSION);
    expect(manifest.files["SKILL.md"]).toBe(hashText(text("SKILL.md")));
    // No AGENTS.md unless asked for.
    expect(existsSync(path.join(dir, "AGENTS.md"))).toBe(false);

    const again = await runSkill({ cwd: dir });
    expect(new Set(Object.values(actions(again)))).toEqual(new Set(["unchanged"]));
  });

  it("updates files that are as ftg wrote them, and asks before touching one a person edited", async () => {
    const dir = makeProject();
    await runSkill({ cwd: dir });
    const manifestPath = path.join(dir, DIR, ".ftg-skill.json");
    const cliPath = path.join(dir, DIR, "reference/cli.md");

    // An older ftg wrote this file: it differs from today's, but nobody touched it since.
    const old = "# ftg commands\n\nAn older version of this file.\n";
    writeFileSync(cliPath, old);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, files: { ...manifest.files, "reference/cli.md": hashText(old) } }));
    const upgraded = await runSkill({ cwd: dir });
    expect(actions(upgraded)[`${DIR}/reference/cli.md`]).toBe("overwrite");
    expect(read(dir, `${DIR}/reference/cli.md`)).toBe(text("reference/cli.md"));

    // A person added their own notes.
    const mine = `${text("reference/forms.md")}\n## Our own rules\n\nAlways use the tabs layout.\n`;
    writeFileSync(path.join(dir, DIR, "reference/forms.md"), mine);
    const refused = await problem(runSkill({ cwd: dir }));
    expect(refused).toMatchObject({ code: "CONFLICT", exitCode: 2 });
    expect(refused.message).toContain(`${DIR}/reference/forms.md`);
    expect(refused.fix).toContain("--on-conflict keep");

    const kept = await runSkill({ cwd: dir, onConflict: "keep" });
    expect(actions(kept)[`${DIR}/reference/forms.md`]).toBe("keep");
    expect(read(dir, `${DIR}/reference/forms.md`)).toBe(mine);
    // Keeping it does not make it ftg's: the next run still sees a file edited by hand.
    expect((await problem(runSkill({ cwd: dir }))).code).toBe("CONFLICT");

    const beside = await runSkill({ cwd: dir, onConflict: "new" });
    expect(actions(beside)[`${DIR}/reference/forms.md`]).toBe("new");
    expect(read(dir, `${DIR}/reference/forms.md.new`)).toBe(text("reference/forms.md"));
    expect(read(dir, `${DIR}/reference/forms.md`)).toBe(mine);

    await runSkill({ cwd: dir, onConflict: "replace" });
    expect(read(dir, `${DIR}/reference/forms.md`)).toBe(text("reference/forms.md"));
    expect(new Set(Object.values(actions(await runSkill({ cwd: dir }))))).toEqual(new Set(["unchanged"]));
  });

  it("points other assistants at the skill from AGENTS.md, without touching what is already there", async () => {
    const dir = makeProject();
    writeFileSync(path.join(dir, "AGENTS.md"), "# Notes for agents\n\nUse pnpm.\n");
    const first = await runSkill({ cwd: dir, agents: true });
    expect(first.agents).toBe("AGENTS.md");
    expect(actions(first)["AGENTS.md"]).toBe("overwrite");
    const agents = read(dir, "AGENTS.md");
    expect(agents.startsWith("# Notes for agents\n\nUse pnpm.\n\n<!-- ftg:start -->\n## Forms and tables (ftg)")).toBe(true);
    expect(agents).toContain("read `.claude/skills/ftg/SKILL.md`");
    expect(agents.trimEnd().endsWith("<!-- ftg:end -->")).toBe(true);

    // Run again, and after someone wrote below the block: one block, their text intact.
    writeFileSync(path.join(dir, "AGENTS.md"), `${agents}\n## Deploys\n\nAsk first.\n`);
    await runSkill({ cwd: dir, agents: true });
    const after = read(dir, "AGENTS.md");
    expect(after.match(/<!-- ftg:start -->/g)).toHaveLength(1);
    expect(after).toContain("Use pnpm.");
    expect(after.trimEnd().endsWith("## Deploys\n\nAsk first.")).toBe(true);

    // Without the file it is created.
    const fresh = makeProject();
    await runSkill({ cwd: fresh, agents: true, dir: ".ai/skills" });
    expect(read(fresh, "AGENTS.md")).toContain("read `.ai/skills/ftg/SKILL.md`");
    expect(existsSync(path.join(fresh, ".ai/skills/ftg/SKILL.md"))).toBe(true);
  });

  it("refuses a folder outside the project", async () => {
    const dir = makeProject();
    expect(await problem(runSkill({ cwd: dir, dir: "../elsewhere" }))).toMatchObject({ code: "BAD_FLAG", exitCode: 2 });
  });

  it("finds the skill where the package keeps it", () => {
    expect(skillSource().replace(/\\/g, "/")).toBe(`${repoRoot.replace(/\\/g, "/")}/skill`);
  });
});

describe("ftg init", () => {
  it("installs the skill with everything else, says so, and can be told not to", async () => {
    const dir = makeProject();
    const result = await runInit({ cwd: dir });
    expect(actions(result)[`${DIR}/SKILL.md`]).toBe("create");
    expect(existsSync(path.join(dir, DIR, "reference/tables.md"))).toBe(true);
    expect((result.nextSteps as string[]).some((step) => step.includes(`a skill that explains ftg is in ${DIR}`))).toBe(true);

    const without = makeProject();
    const skipped = await runInit({ cwd: without, skill: false });
    expect(Object.keys(actions(skipped)).some((file) => file.startsWith(".claude/"))).toBe(false);
    expect(existsSync(path.join(without, ".claude"))).toBe(false);
    expect((skipped.nextSteps as string[]).some((step) => step.includes("skill"))).toBe(false);
  });

  it("never stops over a skill file someone edited", async () => {
    const dir = makeProject();
    await runInit({ cwd: dir });
    writeFileSync(path.join(dir, DIR, "SKILL.md"), "---\nname: ftg\ndescription: ours\n---\n\nOur own version.\n");
    const again = await runInit({ cwd: dir });
    expect(again.ok).toBe(true);
    expect(actions(again)[`${DIR}/SKILL.md`]).toBe("keep");
    expect(read(dir, `${DIR}/SKILL.md`)).toContain("Our own version.");
  });
});
