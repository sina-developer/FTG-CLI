import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { shadcnComponentFor, tablePrimitives, type FtgUiPrimitive } from "../../core/ui-contract";
import { PACKAGE_NAME } from "../../core/version";
import { widgetMetas } from "../../widgets/metas";
import { readJsonc } from "./detect";

/** Primitives the form engine itself draws with, besides what each widget needs. */
const ENGINE_PRIMITIVES: FtgUiPrimitive[] = ["Button", "Label", "Tabs", "TabsList", "TabsTrigger", "TabsContent"];

/** What the project uses ftg for. Tables need more of the UI kit than forms do. */
export type UiScope = { tables?: boolean };

export function requiredPrimitives(scope: UiScope = {}): FtgUiPrimitive[] {
  const all = new Set<FtgUiPrimitive>(ENGINE_PRIMITIVES);
  for (const meta of widgetMetas) for (const primitive of meta.ui) all.add(primitive);
  if (scope.tables) for (const primitive of tablePrimitives) all.add(primitive);
  // Contract order keeps the generated file stable.
  return (Object.keys(shadcnComponentFor) as FtgUiPrimitive[]).filter((primitive) => all.has(primitive));
}

/** shadcn component files (input, select, …) that provide the required primitives. */
export function requiredComponents(scope: UiScope = {}): string[] {
  return [...new Set(requiredPrimitives(scope).map((primitive) => shadcnComponentFor[primitive]))];
}

export type ShadcnState = {
  installed: boolean;
  /** Import path of the components folder inside the project, e.g. "@/components/ui". */
  importPath: string;
  /** Absolute folder of the component files, when it could be resolved. */
  uiDir?: string;
  missing: string[];
};

function resolveAlias(projectRoot: string, importPath: string): string | undefined {
  for (const name of ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"]) {
    const config = readJsonc(path.join(projectRoot, name));
    const options = (config?.compilerOptions ?? {}) as { baseUrl?: string; paths?: Record<string, string[]> };
    const base = path.resolve(projectRoot, options.baseUrl ?? ".");
    for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
      const prefix = pattern.replace(/\*$/, "");
      const target = targets[0];
      if (!target || !importPath.startsWith(prefix)) continue;
      const resolved = path.resolve(base, target.replace(/\*$/, "") + importPath.slice(prefix.length));
      if (existsSync(resolved)) return resolved;
    }
  }
  // Without a usable tsconfig alias, try the conventional locations.
  const tail = importPath.replace(/^[@~]\//, "");
  return [path.join(projectRoot, "src", tail), path.join(projectRoot, tail), path.join(projectRoot, "app", tail)].find((dir) =>
    existsSync(dir),
  );
}

/** Reads shadcn's components.json and checks which required components are present. */
export function inspectShadcn(projectRoot: string, scope: UiScope = {}): ShadcnState {
  const config = readJsonc(path.join(projectRoot, "components.json"));
  if (!config) return { installed: false, importPath: "@/components/ui", missing: requiredComponents(scope) };
  const aliases = (config.aliases ?? {}) as { ui?: string; components?: string };
  const importPath = aliases.ui ?? `${aliases.components ?? "@/components"}/ui`;
  const uiDir = resolveAlias(projectRoot, importPath);
  const missing = requiredComponents(scope).filter(
    (component) => !uiDir || !["tsx", "jsx", "ts", "js"].some((ext) => existsSync(path.join(uiDir, `${component}.${ext}`))),
  );
  return { installed: true, importPath, uiDir, missing };
}

/** The injected UI kit: one import per shadcn component file, checked against the contract by TypeScript. */
export function uiFile(importPath: string, scope: UiScope = {}): string {
  const byComponent = new Map<string, FtgUiPrimitive[]>();
  for (const primitive of requiredPrimitives(scope)) {
    const component = shadcnComponentFor[primitive];
    byComponent.set(component, [...(byComponent.get(component) ?? []), primitive]);
  }
  const imports = [...byComponent.entries()]
    .map(([component, primitives]) => `import { ${primitives.join(", ")} } from "${importPath}/${component}";`)
    .join("\n");
  const members = requiredPrimitives(scope)
    .map((primitive) => `  ${primitive},`)
    .join("\n");
  return `// Written by \`ftg init\`. This is the only place ftg touches your UI kit: forms draw with
// whatever is listed here. To move to another kit (for example @acme/ui), change the imports.
// A missing component or incompatible props fail type-checking here, not in production.
import type { FtgUiContract } from "${PACKAGE_NAME}";
${imports}

export const ui = {
${members}
} satisfies FtgUiContract;
`;
}

export function shadcnCommand(args: string[]): string {
  return `npx shadcn@latest ${args.join(" ")}`;
}

/** Runs the shadcn CLI in the project with its own output and prompts visible. */
export function runShadcn(projectRoot: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(shadcnCommand(args), { cwd: projectRoot, stdio: "inherit", shell: true });
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(1));
  });
}

export type UiFilePlan =
  | { action: "ok" }
  /** The file is as ftg wrote it for forms: it can be rewritten with the table parts added. */
  | { action: "upgrade"; content: string }
  /** The file was edited by hand: say what to add instead of touching it. */
  | { action: "manual"; lines: string[] };

/** What to do about `ftg.ui.ts` when the project starts using tables. */
export function planTableUi(current: string, importPath: string): UiFilePlan {
  if (/\bTableRow\b/.test(current) && /\bDropdownMenuItem\b/.test(current)) return { action: "ok" };
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();
  if (normalize(current) === normalize(uiFile(importPath))) return { action: "upgrade", content: uiFile(importPath, { tables: true }) };
  const byComponent = new Map<string, string[]>();
  for (const primitive of tablePrimitives) {
    const component = shadcnComponentFor[primitive];
    byComponent.set(component, [...(byComponent.get(component) ?? []), primitive]);
  }
  return {
    action: "manual",
    lines: [
      ...[...byComponent.entries()].map(([component, primitives]) => `import { ${primitives.join(", ")} } from "${importPath}/${component}";`),
      `and add to the ui object: ${tablePrimitives.join(", ")}`,
    ],
  };
}
