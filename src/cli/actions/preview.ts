import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { TableDef } from "../../core/table-types";
import type { FormDef } from "../../core/types";
import { findProjectRoot, importProjectModule, loadConfig, type LoadedConfig } from "../project/config";
import { findFiles } from "../project/layout";
import { projectMetas } from "../project/widgets";
import { startPreview, type PreviewHandle } from "../preview/server";
import { CliError } from "../util/output";
import { relativePosix } from "../util/paths";
import type { SourceFile } from "./generate";

export type Previewable = { feature: string; operation: string; entity: string; kind: "form" | "table"; /** The form or table file, relative to the project root. */ file: string };

/** The forms and tables ftg generated in this project, from the provenance files. */
export function listPreviewable(loaded: LoadedConfig): Previewable[] {
  const found: Previewable[] = [];
  for (const scanRoot of loaded.layout.scanRoots) {
    for (const file of findFiles(scanRoot, [".source.json"])) {
      try {
        const source = JSON.parse(readFileSync(file, "utf8")) as SourceFile;
        for (const [operation, entry] of Object.entries(source.operations ?? {})) {
          const file = entry.kind === "list" ? entry.table : entry.form;
          if (file && existsSync(path.resolve(loaded.projectRoot, file))) {
            found.push({ feature: entry.feature, operation, entity: source.resource, kind: entry.kind === "list" ? "table" : "form", file });
          }
        }
      } catch {
        // An unreadable provenance file is `ftg validate`'s to report.
      }
    }
  }
  return found.sort((a, b) => a.feature.localeCompare(b.feature));
}

/** Starts the gallery: every input type on one page, with the project's components and theme. Needs nothing generated. */
export async function openGallery(options: { cwd: string; port?: number; quiet?: boolean }): Promise<{ handle: PreviewHandle; widgets: string[]; projectWidgets: string[] }> {
  const projectRoot = findProjectRoot(options.cwd);
  const loaded = await loadConfig(projectRoot);
  const projectWidgets = [...(loaded.config.registry?.widgets ?? [])].sort();
  const handle = await startPreview(loaded, { kind: "gallery", title: "Input types", projectWidgets }, { port: options.port, quiet: options.quiet });
  return { handle, widgets: Object.keys(projectMetas()), projectWidgets };
}

/** Starts the live preview of a form or table that exists in the project. Edits to its file show up as they are saved. */
export async function openPreview(options: { cwd: string; feature: string; port?: number; quiet?: boolean }): Promise<{ handle: PreviewHandle; target: Previewable }> {
  const projectRoot = findProjectRoot(options.cwd);
  const loaded = await loadConfig(projectRoot);
  const all = listPreviewable(loaded);
  const target = all.find((entry) => entry.feature === options.feature);
  if (!target) {
    throw new CliError({
      code: "FEATURE_NOT_FOUND",
      message: `No generated form or table in a feature named "${options.feature}".`,
      fix: all.length > 0 ? `Use one of: ${all.map((entry) => entry.feature).join(", ")}.` : "Generate one first: `ftg create`.",
    });
  }
  const file = path.resolve(projectRoot, target.file);
  let exported: Record<string, unknown>;
  try {
    exported = await importProjectModule(file, projectRoot);
  } catch (error) {
    throw new CliError({
      code: "SCHEMA_UNLOADABLE",
      file: target.file,
      message: `Could not load ${target.file}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
      fix: "Run `ftg validate` to see what is wrong with it.",
    });
  }
  const importPath = `/${relativePosix(projectRoot, file)}`;
  const values = Object.values(exported).filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object");
  if (target.kind === "table") {
    const table = values.find((value) => "columns" in value && "query" in value) as TableDef | undefined;
    if (!table) {
      throw new CliError({ code: "TABLE_NOT_FOUND", file: target.file, message: `${target.file} does not export a table.`, fix: "Export the result of defineTable({...}) from that file." });
    }
    const handle = await startPreview(loaded, { kind: "file", title: target.feature, table, importPath }, { port: options.port, quiet: options.quiet });
    return { handle, target };
  }
  const form = values.find((value) => "sections" in value && "operation" in value) as FormDef | undefined;
  if (!form) {
    throw new CliError({ code: "FORM_NOT_FOUND", file: target.file, message: `${target.file} does not export a form.`, fix: "Export the result of defineForm({...}) from that file." });
  }
  const handle = await startPreview(loaded, { kind: "file", title: target.feature, form, importPath }, { port: options.port, quiet: options.quiet });
  return { handle, target };
}
