import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FormDef } from "../src/core";
import { buildFormView } from "../src/cli/gen/form";
import { findPreset } from "../src/cli/gen/layouts";
import { buildResource } from "../src/cli/openapi/ir";
import { loadSpec } from "../src/cli/openapi/load";
import { requiredComponents } from "../src/cli/project/shadcn";

export const repoRoot = path.resolve(__dirname, "..");
export const exampleSpec = path.join(repoRoot, "examples", "core-api.yaml");

/** A throwaway project that looks like an app with shadcn/ui set up. */
export function makeProject(options: { shadcn?: boolean; skipComponents?: string[]; inside?: string; devDependencies?: Record<string, string>; tables?: boolean } = {}): string {
  // `inside` puts the project under a folder of this repo, so its files can resolve the repo's packages.
  if (options.inside) mkdirSync(options.inside, { recursive: true });
  const dir = mkdtempSync(path.join(options.inside ?? os.tmpdir(), "ftg-test-"));
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "fixture", private: true, dependencies: { react: "^19.0.0" }, devDependencies: options.devDependencies ?? {} }),
  );
  writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } } }));
  mkdirSync(path.join(dir, "openapi"), { recursive: true });
  cpSync(exampleSpec, path.join(dir, "openapi", "core-api.yaml"));
  if (options.shadcn !== false) {
    writeFileSync(path.join(dir, "components.json"), JSON.stringify({ aliases: { components: "@/components", ui: "@/components/ui" } }));
    mkdirSync(path.join(dir, "src", "components", "ui"), { recursive: true });
    // `tables` adds the components tables draw with (table, checkbox, dropdown-menu…).
    for (const component of requiredComponents({ tables: options.tables })) {
      if (options.skipComponents?.includes(component)) continue;
      writeFileSync(path.join(dir, "src", "components", "ui", `${component}.tsx`), "export {};\n");
    }
  }
  return dir;
}

/** Builds a form schema in memory, the same way the generator does before printing it. */
export async function exampleForm(operationId: string, layout = "two-column"): Promise<FormDef> {
  const spec = await loadSpec(exampleSpec, repoRoot);
  const ir = buildResource(spec, "User", [operationId], "core");
  const preset = findPreset(layout);
  if (!preset) throw new Error(`no preset ${layout}`);
  const view = buildFormView(ir, operationId, preset);
  const operation = ir.operations[operationId];
  if (!operation) throw new Error(`no operation ${operationId}`);
  return { format: 1, id: view.id, model: ir.model, operation, layout: view.layout, sections: view.sections, rules: [], submit: view.submit };
}

/** The native-element kit the package ships for tests. */
export { testUi as stubUi } from "../src/testing";
