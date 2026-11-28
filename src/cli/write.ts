import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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
  const todo = items.filter((item) => writesOwnPath(item.action) || item.action === "new");
  if (todo.length === 0) return written;
  // The project root is what is left of a path once its project-relative part is taken off.
  // A file inside the project says where the project is (one in a shared package beside it does not).
  const inside = todo.find((item) => !item.rel.startsWith("..") && item.path.split(path.sep).join("/").endsWith(item.rel));
  const lock = inside ? await takeWriteLock(inside.path.slice(0, inside.path.length - inside.rel.length)) : { release: async () => {} };
  try {
    for (const item of todo) {
      const target = item.action === "new" ? `${item.path}.new` : item.path;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, item.content, "utf8");
      written.push(item.action === "new" ? `${item.rel}.new` : item.rel);
    }
  } finally {
    await lock.release();
  }
  return written;
}

/**
 * While files are being written the project is briefly inconsistent: a contract file may already
 * name a field its form does not have yet. A second ftg process that reads at that moment (an
 * `ftg validate` started beside an `ftg generate`) would report errors that are gone a second
 * later. The writer leaves a marker; readers wait for it to go.
 */
const lockFile = (projectRoot: string) => path.join(projectRoot, "node_modules", ".cache", "ftg", "writing.lock");
/** A marker older than this is from a run that died; it is ignored. */
const LOCK_STALE_MS = 30_000;

async function takeWriteLock(projectRoot: string): Promise<{ release: () => Promise<void> }> {
  const file = lockFile(projectRoot);
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${process.pid}\n`, "utf8");
  } catch {
    // A read-only node_modules: write without the marker, as before.
    return { release: async () => {} };
  }
  return { release: () => rm(file, { force: true }).catch(() => {}) };
}

/**
 * Waits until no other ftg process is writing into the project. Returns false when one still
 * was after `timeoutMs`, so the caller can say that what it read may be half-written.
 */
export async function waitForWriters(projectRoot: string, timeoutMs = 10_000): Promise<boolean> {
  const file = lockFile(projectRoot);
  const started = Date.now();
  for (;;) {
    let age: number;
    try {
      age = Date.now() - (await stat(file)).mtimeMs;
    } catch {
      return true;
    }
    if (age > LOCK_STALE_MS) return true;
    if (Date.now() - started >= timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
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
