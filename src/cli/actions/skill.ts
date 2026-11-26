import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FTG_VERSION } from "../../core/version";
import { hashText } from "../openapi/load";
import { findProjectRoot } from "../project/config";
import { CliError, type CommandResult } from "../util/output";
import { relativePosix } from "../util/paths";
import { commit, plan, type ConflictPolicy, type PlanItem, type PlannedFile } from "../write";

/** Where assistants look for skills, relative to the project root. */
export const DEFAULT_SKILL_DIR = ".claude/skills";
const SKILL_NAME = "ftg";
/** Records what ftg wrote, so a later run can tell a file edited by hand from one that is only out of date. */
const MANIFEST = ".ftg-skill.json";
const AGENTS_FILE = "AGENTS.md";
const BLOCK_START = "<!-- ftg:start -->";
const BLOCK_END = "<!-- ftg:end -->";

/** The folder of the skill as this package ships it: beside `dist/` when installed, at the repository root in source. */
export function skillSource(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, "skill");
    if (existsSync(path.join(candidate, "SKILL.md"))) return candidate;
    dir = path.dirname(dir);
  }
  throw new CliError({ code: "SKILL_MISSING", message: "This copy of ftg does not contain its skill files.", fix: "Reinstall ftg, then run `ftg skill` again." });
}

function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const rel = prefix ? `${prefix}/${name}` : name;
      return statSync(path.join(dir, name)).isDirectory() ? listFiles(path.join(dir, name), rel) : [rel];
    });
}

/** The skill's files as they are installed: the package's own, with the version they were written for. */
export function skillFiles(): { rel: string; content: string }[] {
  const source = skillSource();
  return listFiles(source).map((rel) => {
    const content = readFileSync(path.join(source, rel), "utf8").replace(/\r\n/g, "\n");
    return {
      rel,
      content: rel === "SKILL.md" ? `${content.trimEnd()}\n\n---\n\nWritten for ftg ${FTG_VERSION}. After upgrading ftg, run \`ftg skill\` to bring these files up to date.\n` : content,
    };
  });
}

function agentsBlock(skillDir: string): string {
  return `${BLOCK_START}
## Forms and tables (ftg)

This project builds its forms and tables with ftg, which generates them from the OpenAPI spec.
Before adding or changing a form, a table, a field permission or anything in \`*.form.ts\`,
\`*.table.ts\`, \`*.model.ts\`, \`*.api.ts\` or \`*.access.ts\`, read \`${skillDir}/SKILL.md\`.

- Generate with \`ftg generate form|table … --json\`; do not write forms or tables by hand.
- Never edit a \`*.gen.ts\` file.
- Run \`ftg validate --json\` after every change and fix what it reports.
${BLOCK_END}`;
}

export type SkillOptions = {
  cwd: string;
  /** Folder that holds skill folders (default: `.claude/skills`). The skill goes into `<dir>/ftg`. */
  dir?: string;
  /** Also point other assistants at the skill from `AGENTS.md`. */
  agents?: boolean;
  onConflict?: ConflictPolicy;
  dryRun?: boolean;
};

/**
 * What installing the skill would write. A file is replaced without asking when it is still as
 * ftg wrote it; a file edited by hand since is a conflict, like any generated file a person changed.
 */
export async function planSkill(projectRoot: string, options: Pick<SkillOptions, "dir" | "agents" | "onConflict"> = {}): Promise<{ items: PlanItem[]; dir: string }> {
  const dir = (options.dir ?? DEFAULT_SKILL_DIR).replace(/\\/g, "/").replace(/\/+$/, "");
  const target = path.resolve(projectRoot, dir, SKILL_NAME);
  if (path.relative(projectRoot, target).startsWith("..")) {
    throw new CliError({ code: "BAD_FLAG", message: `--dir must be a folder inside the project, got "${options.dir}".`, fix: `Use a folder such as ${DEFAULT_SKILL_DIR}.` });
  }
  let recorded: Record<string, string> = {};
  try {
    recorded = (JSON.parse(readFileSync(path.join(target, MANIFEST), "utf8")) as { files?: Record<string, string> }).files ?? {};
  } catch {
    // First install, or the record is gone: existing files that differ are then treated as edited.
  }
  const sources = skillFiles();
  const files: PlannedFile[] = sources.map((file) => ({
    path: path.join(target, file.rel),
    rel: relativePosix(projectRoot, path.join(target, file.rel)),
    content: file.content,
    kind: "editable",
    recordedHash: recorded[file.rel],
  }));
  const items = await plan(files, options.onConflict);
  // The record names, for each file, what is on disk after this run as ftg's own: a kept file keeps its old entry.
  const hashes: Record<string, string> = {};
  sources.forEach((file, index) => {
    const action = (items[index] as PlanItem).action;
    const kept = action === "keep" || action === "new" || action === "conflict";
    const hash = kept ? recorded[file.rel] : hashText(file.content);
    if (hash) hashes[file.rel] = hash;
  });
  const manifest = path.join(target, MANIFEST);
  const extra: PlannedFile[] = [{ path: manifest, rel: relativePosix(projectRoot, manifest), content: `${JSON.stringify({ version: FTG_VERSION, files: hashes }, null, 2)}\n`, kind: "generated" }];

  if (options.agents) {
    const agentsPath = path.join(projectRoot, AGENTS_FILE);
    const block = agentsBlock(relativePosix(projectRoot, target));
    const current = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8").replace(/\r\n/g, "\n") : "";
    const start = current.indexOf(BLOCK_START);
    const end = current.indexOf(BLOCK_END);
    // Only ftg's own block is touched; everything else in the file stays as it is.
    const next = start >= 0 && end > start ? current.slice(0, start) + block + current.slice(end + BLOCK_END.length) : `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${block}\n`;
    extra.push({ path: agentsPath, rel: AGENTS_FILE, content: next, kind: "generated" });
  }
  return { items: [...items, ...(await plan(extra))], dir: relativePosix(projectRoot, target) };
}

/** `ftg skill`: installs or updates the skill that teaches an AI assistant how to work with ftg in this project. */
export async function runSkill(options: SkillOptions): Promise<CommandResult> {
  const projectRoot = findProjectRoot(options.cwd);
  const { items, dir } = await planSkill(projectRoot, options);
  const conflicts = items.filter((item) => item.action === "conflict");
  if (conflicts.length > 0) {
    throw new CliError({
      code: "CONFLICT",
      message: `These skill files were edited by hand since ftg wrote them: ${conflicts.map((item) => item.rel).join(", ")}.`,
      fix: "Pass --on-conflict keep (leave them), replace (take the new version) or new (write the new version beside each as .new).",
    });
  }
  if (!options.dryRun) await commit(items);
  return {
    ok: true,
    command: "skill",
    dryRun: options.dryRun === true,
    version: FTG_VERSION,
    dir,
    files: items.map((item) => ({ path: item.rel, action: item.action })),
    agents: options.agents ? AGENTS_FILE : null,
  };
}
