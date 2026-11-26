import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashText } from "./openapi/load";

/**
 * How a planned file behaves when it already exists:
 * - generated: always rewritten (`*.gen.ts`, provenance).
 * - editable:  rewritten only if untouched since ftg wrote it; otherwise a conflict.
 * - once:      created if missing, never touched again.
 */
export type FileKind = "generated" | "editable" | "once";

export type PlannedFile = {
  /** Absolute path. */
  path: string;
  /** Path relative to the project root, forward slashes. */
  rel: string;
  content: string;
  kind: FileKind;
  /** Hash ftg recorded the last time it wrote this file. */
  recordedHash?: string;
};

export type Action =
  | "create"
  | "overwrite"
  | "unchanged"
  | "exists" // a `once` file that is already there
  | "conflict" // hand-edited, undecided
  | "keep" // hand-edited, kept
  | "replace" // hand-edited, replaced
  | "new"; // hand-edited, new version written beside it as .new

export type PlanItem = PlannedFile & { action: Action; current?: string };

export type ConflictPolicy = "keep" | "replace" | "new";

/** Compares planned files with what is on disk. Reads only; nothing is written here. */
export async function plan(files: PlannedFile[], policy?: ConflictPolicy): Promise<PlanItem[]> {
  const items: PlanItem[] = [];
  for (const file of files) {
    if (!existsSync(file.path)) {
      items.push({ ...file, action: "create" });
      continue;
    }
    const current = await readFile(file.path, "utf8");
    const same = hashText(current) === hashText(file.content);
    if (file.kind === "once") items.push({ ...file, action: "exists", current });
    else if (same) items.push({ ...file, action: "unchanged", current });
    else if (file.kind === "generated") items.push({ ...file, action: "overwrite", current });
    else if (file.recordedHash && hashText(current) === file.recordedHash) {
      // Untouched since ftg wrote it: safe to replace silently.
      items.push({ ...file, action: "overwrite", current });
    } else {
      items.push({ ...file, action: policy ?? "conflict", current });
    }
  }
  return items;
}

/** Whether ftg's content ends up on disk at the file's own path. */
export function writesOwnPath(action: Action): boolean {
  return action === "create" || action === "overwrite" || action === "replace";
}

/**
 * Writes everything in one go, after all questions are answered, so an interrupted run
 * leaves the project as it was. Returns the paths written, relative to the project root.
 */
export async function commit(items: PlanItem[]): Promise<string[]> {
  const written: string[] = [];
  for (const item of items) {
    const target = item.action === "new" ? `${item.path}.new` : item.path;
    if (!writesOwnPath(item.action) && item.action !== "new") continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, item.content, "utf8");
    written.push(item.action === "new" ? `${item.rel}.new` : item.rel);
  }
  return written;
}

/** Renders written paths as a directory tree. */
export function tree(paths: string[]): string {
  type Node = { [name: string]: Node };
  const root: Node = {};
  for (const file of [...paths].sort()) {
    let node = root;
    for (const part of file.split("/")) node = node[part] ??= {};
  }
  const lines: string[] = [];
  const walk = (node: Node, prefix: string) => {
    const names = Object.keys(node);
    names.forEach((name, index) => {
      const last = index === names.length - 1;
      const child = node[name] as Node;
      const isDir = Object.keys(child).length > 0;
      lines.push(`${prefix}${last ? "└─ " : "├─ "}${name}${isDir ? "/" : ""}`);
      walk(child, `${prefix}${last ? "   " : "│  "}`);
    });
  };
  walk(root, "");
  return lines.join("\n");
}
