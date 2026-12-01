import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { baseUiAdapters, shadcnComponentFor, tablePrimitives, type FtgUiPrimitive } from "../../core/ui-contract";
import { PACKAGE_NAME } from "../../core/version";
import { widgetMetas } from "../../widgets/metas";
import { CliError } from "../util/output";
import { readJsonc, readPackageJson } from "./detect";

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

/**
 * The primitives library under the project's shadcn/ui components. shadcn writes it into the
 * style name in components.json: "radix-nova", "base-nova". Older styles ("new-york",
 * "default") are Radix.
 */
export type ShadcnBase = "radix" | "base";

export type ShadcnState = {
  installed: boolean;
  /** Import path of the components folder inside the project, e.g. "@/components/ui". */
  importPath: string;
  /** Absolute folder of the component files, when it could be resolved. */
  uiDir?: string;
  missing: string[];
  base: ShadcnBase;
};

const COMPONENT_EXTENSIONS = ["tsx", "jsx", "ts", "js"];

function componentSource(uiDir: string | undefined, component: string): string | undefined {
  if (!uiDir) return undefined;
  for (const ext of COMPONENT_EXTENSIONS) {
    const file = path.join(uiDir, `${component}.${ext}`);
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  return undefined;
}

/**
 * Radix or Base UI, from (in order) the style in components.json, the imports of the component
 * files already in the project, and the project's dependencies. Without any sign: Radix, which is
 * what every shadcn style before the "-nova" ones used.
 */
export function detectShadcnBase(projectRoot: string, config: Record<string, unknown> | undefined, uiDir?: string): ShadcnBase {
  const style = typeof config?.style === "string" ? config.style : "";
  if (/^base-/.test(style)) return "base";
  if (/^radix-/.test(style)) return "radix";
  for (const component of ["select", "checkbox", "dropdown-menu", "dialog", "button"]) {
    const source = componentSource(uiDir, component);
    if (source && /from\s+["']@base-ui(-components)?\/react/.test(source)) return "base";
    if (source && /from\s+["'](radix-ui|@radix-ui\/)/.test(source)) return "radix";
  }
  const pkg = readPackageJson(projectRoot) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | undefined;
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const radix = "radix-ui" in deps || Object.keys(deps).some((name) => name.startsWith("@radix-ui/"));
  const base = "@base-ui/react" in deps || "@base-ui-components/react" in deps;
  return base && !radix ? "base" : "radix";
}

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
  if (!config) return { installed: false, importPath: "@/components/ui", missing: requiredComponents(scope), base: "radix" };
  const aliases = (config.aliases ?? {}) as { ui?: string; components?: string };
  const importPath = aliases.ui ?? `${aliases.components ?? "@/components"}/ui`;
  const uiDir = resolveAlias(projectRoot, importPath);
  const missing = requiredComponents(scope).filter(
    (component) => !uiDir || !COMPONENT_EXTENSIONS.some((ext) => existsSync(path.join(uiDir, `${component}.${ext}`))),
  );
  return { installed: true, importPath, uiDir, missing, base: detectShadcnBase(projectRoot, config, uiDir) };
}

/**
 * What the Base UI adapters cannot work around. The adapters rely on Base UI 1.x (`items` on
 * Select, `preventBaseUIHandler`) and on the extra exports listed in `baseUiAdapters`.
 * Throws a CliError naming the fix; returns quietly for Radix projects and when all is in place.
 */
export function assertBaseUiAdaptable(projectRoot: string, shadcn: ShadcnState, scope: UiScope = {}): void {
  if (shadcn.base !== "base") return;
  const pkg = readPackageJson(projectRoot) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | undefined;
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if ("@base-ui-components/react" in deps && !("@base-ui/react" in deps)) {
    throw new CliError({
      code: "BASE_UI_OUTDATED",
      message: "This project's shadcn/ui components use the pre-release Base UI package (@base-ui-components/react). ftg adapts Base UI 1.x (@base-ui/react).",
      fix: `Update the components: \`${shadcnCommand(["add", ...requiredComponents(scope), "--overwrite", "--yes"])}\`, then run ftg again. Or use the Radix components: \`${shadcnCommand(["init", "-b", "radix"])}\`.`,
    });
  }
  const wanted = new Set(requiredPrimitives(scope));
  const lacking: string[] = [];
  for (const [primitive, extras] of Object.entries(baseUiAdapters) as [FtgUiPrimitive, string[]][]) {
    if (!wanted.has(primitive) || extras.length === 0) continue;
    const component = shadcnComponentFor[primitive];
    const source = componentSource(shadcn.uiDir, component);
    // A file that is not there yet is installed by shadcn, which writes the full component.
    if (source === undefined) continue;
    for (const extra of extras) if (!new RegExp(`\\b${extra}\\b`).test(source)) lacking.push(`${extra} (from ${component})`);
  }
  if (lacking.length > 0) {
    const files = [...new Set(lacking.map((entry) => entry.replace(/^.*\(from (.*)\)$/, "$1")))];
    throw new CliError({
      code: "BASE_UI_COMPONENT_INCOMPLETE",
      message: `The Base UI adapters in ftg.ui.ts need components these shadcn/ui files do not export: ${lacking.join(", ")}.`,
      fix: `Restore the files: \`${shadcnCommand(["add", ...files, "--overwrite", "--yes"])}\`, or add the missing export by hand. Then run ftg again.`,
      missing: lacking,
    });
  }
}

/** Groups primitives by the shadcn file that provides them, in contract order. */
function importsFor(primitives: FtgUiPrimitive[], base: ShadcnBase): Map<string, string[]> {
  const byComponent = new Map<string, string[]>();
  const add = (component: string, name: string) => {
    const names = byComponent.get(component) ?? [];
    if (!names.includes(name)) names.push(name);
    byComponent.set(component, names);
  };
  for (const primitive of primitives) {
    const component = shadcnComponentFor[primitive];
    add(component, primitive);
    if (base === "base") for (const extra of baseUiAdapters[primitive] ?? []) add(component, extra);
  }
  return byComponent;
}

/** One `ui` entry: the component itself, or for Base UI the adapter around it. */
function member(primitive: FtgUiPrimitive, base: ShadcnBase): string {
  const extras = baseUiAdapters[primitive];
  if (base !== "base" || !extras) return `  ${primitive},`;
  return `  ${primitive}: baseUi.${primitive}(${[primitive, ...extras].join(", ")}),`;
}

/** The injected UI kit: one import per shadcn component file, checked against the contract by TypeScript. */
export function uiFile(importPath: string, scope: UiScope = {}, base: ShadcnBase = "radix"): string {
  const primitives = requiredPrimitives(scope);
  const imports = [...importsFor(primitives, base).entries()]
    .map(([component, names]) => `import { ${names.join(", ")} } from "${importPath}/${component}";`)
    .join("\n");
  const members = primitives.map((primitive) => member(primitive, base)).join("\n");
  if (base === "base") {
    return `// Written by \`ftg init\`. This is the only place ftg touches your UI kit: forms draw with
// whatever is listed here. To move to another kit (for example @acme/ui), change the imports.
// A missing component or incompatible props fail type-checking here, not in production.
//
// Your shadcn/ui components are built on Base UI. ftg's engines speak the Radix flavour of
// shadcn, so the few components whose API differs (Select values, indeterminate checkboxes,
// asChild menu triggers, menu items) go through a thin adapter from ${PACKAGE_NAME}/base-ui.
// Your components still draw everything.
import type { FtgUiContract } from "${PACKAGE_NAME}";
import { baseUi } from "${PACKAGE_NAME}/base-ui";
${imports}

export const ui = {
${members}
} satisfies FtgUiContract;
`;
  }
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

/**
 * The injected UI kit of a project with its own kit (`ui.kit: "custom"`): every primitive is a named
 * export of one module, under its contract name. No shadcn/ui is involved; TypeScript checks the kit
 * against the contract here.
 */
export function customUiFile(importPath: string, scope: UiScope = {}): string {
  const primitives = requiredPrimitives(scope);
  const list = primitives.map((primitive) => `  ${primitive},`).join("\n");
  return `// Written by \`ftg init --kit custom\`. This is the only place ftg touches your UI kit: forms draw with
// whatever is listed here. Each primitive is a named export of ${importPath}.
// A missing component or incompatible props fail type-checking here, not in production.
import type { FtgUiContract } from "${PACKAGE_NAME}";
import {
${list}
} from "${importPath}";

export const ui = {
${list}
} satisfies FtgUiContract;
`;
}

/** What to do about a custom kit's `ftg.ui.ts` when the project starts using tables. */
export function planCustomTableUi(current: string, importPath: string): UiFilePlan {
  if (/\bTableRow\b/.test(current) && /\bDropdownMenuItem\b/.test(current)) return { action: "ok" };
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();
  if (normalize(current) === normalize(customUiFile(importPath))) return { action: "upgrade", content: customUiFile(importPath, { tables: true }) };
  return {
    action: "manual",
    lines: [`import { ${tablePrimitives.join(", ")} } from "${importPath}";`, `and add to the ui object: ${tablePrimitives.join(", ")}`],
  };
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
export function planTableUi(current: string, importPath: string, base: ShadcnBase = "radix"): UiFilePlan {
  if (/\bTableRow\b/.test(current) && /\bDropdownMenuItem\b/.test(current)) return { action: "ok" };
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();
  // A form-only file ftg wrote for either base: it is rewritten for the base the project has now.
  for (const written of ["radix", "base"] as const) {
    if (normalize(current) === normalize(uiFile(importPath, {}, written))) return { action: "upgrade", content: uiFile(importPath, { tables: true }, base) };
  }
  const imports = [...importsFor([...tablePrimitives], base).entries()].map(
    ([component, names]) => `import { ${names.join(", ")} } from "${importPath}/${component}";`,
  );
  return {
    action: "manual",
    lines:
      base === "base"
        ? [
            `import { baseUi } from "${PACKAGE_NAME}/base-ui";`,
            ...imports,
            `and add to the ui object: ${tablePrimitives.map((primitive) => member(primitive, base).trim().replace(/,$/, "")).join(", ")}`,
          ]
        : [...imports, `and add to the ui object: ${tablePrimitives.join(", ")}`],
  };
}
