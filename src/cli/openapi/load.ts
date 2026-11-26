import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { CliError } from "../util/output";
import { isUrl } from "../util/paths";

export type Json = Record<string, unknown>;

export type LoadedSpec = {
  /** As given: a path relative to the project root, or a URL. */
  source: string;
  doc: Json;
  /** sha256 of the file content with line endings normalized. */
  hash: string;
  version: string;
  title: string;
};

/** Hashes text the same way on every platform (git may check files out with CRLF). */
export function hashText(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
}

export async function loadSpec(source: string, projectRoot: string): Promise<LoadedSpec> {
  let text: string;
  if (isUrl(source)) {
    const response = await fetch(source).catch((error: unknown) => {
      throw new CliError({
        code: "SPEC_UNREACHABLE",
        message: `Could not download the spec from ${source}: ${String(error)}`,
        fix: "Check the URL and your network, or download the file and pass its path to --from.",
      });
    });
    if (!response.ok) {
      throw new CliError({
        code: "SPEC_UNREACHABLE",
        message: `Could not download the spec from ${source}: HTTP ${response.status}`,
        fix: "Check the URL, or download the file and pass its path to --from.",
      });
    }
    text = await response.text();
  } else {
    const file = path.resolve(projectRoot, source);
    try {
      text = await readFile(file, "utf8");
    } catch {
      throw new CliError({
        code: "SPEC_NOT_FOUND",
        message: `OpenAPI file not found: ${file}`,
        fix: "Pass an existing .json or .yaml file to --from.",
        file,
      });
    }
  }

  let doc: unknown;
  try {
    doc = text.trimStart().startsWith("{") ? JSON.parse(text) : parseYaml(text);
  } catch (error) {
    throw new CliError({
      code: "SPEC_UNREADABLE",
      message: `Could not parse ${source}: ${error instanceof Error ? error.message : String(error)}`,
      fix: "The file must be valid JSON or YAML.",
    });
  }

  const version = (doc as Json | null)?.openapi;
  if (!doc || typeof doc !== "object" || typeof version !== "string" || !version.startsWith("3.")) {
    throw new CliError({
      code: "SPEC_VERSION",
      message: `${source} is not an OpenAPI 3.x document (found ${typeof version === "string" ? `openapi: ${version}` : "no openapi version"}).`,
      fix: "Use OpenAPI 3.1 or 3.0.3. Swagger 2.0 is not supported; see docs/openapi-backend-rules.md in the ftg package.",
    });
  }

  const info = ((doc as Json).info ?? {}) as Json;
  return {
    source,
    doc: doc as Json,
    hash: hashText(text),
    version: String(info.version ?? ""),
    title: String(info.title ?? ""),
  };
}

/** Follows a local `$ref` (`#/components/...`). Returns the node and, for a component schema, its name. */
export function deref(doc: Json, node: unknown, seen: Set<string> = new Set()): { node: Json; name?: string } {
  if (!node || typeof node !== "object") return { node: {} };
  const ref = (node as Json).$ref;
  if (typeof ref !== "string") return { node: node as Json };
  if (!ref.startsWith("#/")) {
    throw new CliError({
      code: "SPEC_EXTERNAL_REF",
      message: `The spec references another file (${ref}).`,
      fix: "Bundle the spec into a single file so every $ref starts with #/ (see docs/openapi-backend-rules.md in the ftg package, section 1).",
    });
  }
  if (seen.has(ref)) return { node: {}, name: ref.split("/").pop() };
  seen.add(ref);
  let current: unknown = doc;
  for (const part of ref.slice(2).split("/")) {
    current = (current as Json | undefined)?.[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  if (!current || typeof current !== "object") {
    throw new CliError({
      code: "SPEC_BROKEN_REF",
      message: `The spec references ${ref}, which does not exist.`,
      fix: "Fix the $ref in the spec, then run the command again.",
    });
  }
  const resolved = deref(doc, current, seen);
  const name = ref.startsWith("#/components/schemas/") ? ref.split("/").pop() : undefined;
  return { node: resolved.node, name: name ?? resolved.name };
}
