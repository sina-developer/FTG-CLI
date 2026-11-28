import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PACKAGE_NAME } from "../../core/version";
import type { LoadedConfig } from "../project/config";
import { readJsonc } from "../project/detect";
import { tsAliases } from "../project/layout";
import { CliError } from "../util/output";
import { relativePosix } from "../util/paths";
import { buildFixtures, formModule, galleryMainModule, galleryModule, isGallerySource, isTableSource, mainModule, pageHtml, PREVIEW, previewCss, tableMainModule, tableModule, type PreviewSource } from "./page";

/** The few Vite APIs the preview uses, typed loosely because Vite comes from the project. */
type ViteServer = {
  listen: (port?: number) => Promise<unknown>;
  close: () => Promise<void>;
  config: { base: string };
  resolvedUrls?: { local: string[] } | null;
  middlewares: { use: (handler: (req: { url?: string }, res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body: string) => void }, next: () => void) => void) => void };
  transformIndexHtml: (url: string, html: string) => Promise<string>;
  moduleGraph: { getModuleById: (id: string) => unknown; invalidateModule: (module: never) => void };
  ws: { send: (payload: { type: string }) => void };
};
type Vite = { createServer: (config: Record<string, unknown>) => Promise<ViteServer>; rolldownVersion?: string };

function resolveFromProject(projectRoot: string, name: string): string | undefined {
  try {
    return createRequire(path.join(projectRoot, "package.json")).resolve(name);
  } catch {
    return undefined;
  }
}

export type PreviewAvailability = { server: boolean; browser: boolean; reason?: string; fix?: string };

/**
 * Whether a live preview can run here. The server needs Vite in the project; opening a browser
 * needs a desktop (not an SSH session, not CI). Without either, the terminal sketch is used.
 */
export function previewAvailability(projectRoot: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): PreviewAvailability {
  const remote = Boolean(env.SSH_CONNECTION || env.SSH_TTY || env.CI) || (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY);
  if (!resolveFromProject(projectRoot, "vite")) {
    return {
      server: false,
      browser: false,
      reason: "Vite is not installed in this project, and the live preview runs on it.",
      fix: "npm i -D vite   (it is already there if the project uses Vitest)",
    };
  }
  if (!resolveFromProject(projectRoot, `${PACKAGE_NAME}/package.json`)) {
    return { server: false, browser: false, reason: `${PACKAGE_NAME} is not installed in this project, so the page could not load the form engine.`, fix: `Add ${PACKAGE_NAME} to the project's dependencies.` };
  }
  return remote ? { server: true, browser: false, reason: "No desktop browser here (SSH session, CI or no display)." } : { server: true, browser: true };
}

/** The stylesheet that sets up Tailwind and the theme: shadcn records it, otherwise the usual places. */
export function findGlobalCss(projectRoot: string): string | undefined {
  const recorded = (readJsonc(path.join(projectRoot, "components.json"))?.tailwind as { css?: string } | undefined)?.css;
  const candidates = [recorded, "src/app/globals.css", "app/globals.css", "src/index.css", "src/styles/globals.css", "src/globals.css", "src/styles.css", "styles/globals.css", "src/app.css"];
  return candidates.find((candidate): candidate is string => Boolean(candidate) && existsSync(path.join(projectRoot, candidate as string)));
}

export function openBrowser(url: string): void {
  const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    spawn(command, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    // The URL is printed too; failing to open a browser is not an error.
  }
}

export type PreviewHandle = {
  url: string;
  /** The stylesheet used, relative to the project, or undefined when none was found. */
  css?: string;
  /** Shows another form (or another layout of the same one) on the open page. */
  update: (source: PreviewSource) => void;
  close: () => Promise<void>;
};

/**
 * Starts a dev server in the project that serves one page: the form, the table or the input gallery, drawn with the project's
 * own components and stylesheet, against a stand-in backend. It uses the project's Vite and
 * its vite.config when there is one, and writes no files.
 */
export async function startPreview(loaded: LoadedConfig, initial: PreviewSource, options: { port?: number; quiet?: boolean } = {}): Promise<PreviewHandle> {
  const { projectRoot } = loaded;
  const availability = previewAvailability(projectRoot);
  if (!availability.server) {
    throw new CliError({ code: "PREVIEW_UNAVAILABLE", message: availability.reason ?? "The live preview cannot run here.", fix: availability.fix });
  }
  const viteEntry = resolveFromProject(projectRoot, "vite") as string;
  const vite = (await import(pathToFileURL(viteEntry).href)) as Vite;

  const uiFile = path.join(loaded.root, "ftg.ui.ts");
  if (!existsSync(uiFile)) {
    throw new CliError({ code: "UI_MISSING", message: "The UI kit injection file (ftg.ui.ts) is missing.", fix: "Run `ftg init` to create it." });
  }
  const rooted = (absolute: string) => `/${relativePosix(projectRoot, absolute)}`;
  const css = findGlobalCss(projectRoot);
  const engineDist = path.dirname(resolveFromProject(projectRoot, `${PACKAGE_NAME}/package.json`) as string).split(path.sep).join("/") + "/dist";

  // A table page needs the table libraries in the project, like a real page would.
  if (isTableSource(initial)) {
    const libraries = ["@tanstack/react-table", "@tanstack/react-query", "nuqs"].filter((name) => !resolveFromProject(projectRoot, name));
    if (libraries.length > 0) {
      throw new CliError({ code: "PREVIEW_UNAVAILABLE", message: `A table preview needs packages the project does not have: ${libraries.join(", ")}.`, fix: `npm i ${libraries.join(" ")}` });
    }
  }

  let source = initial;
  const modules = (): Record<string, string> => {
    if (isGallerySource(source)) {
      return {
        [PREVIEW.main]: galleryMainModule({ ui: rooted(uiFile) }),
        [PREVIEW.form]: galleryModule(source),
        [PREVIEW.css]: previewCss(css ? rooted(path.join(projectRoot, css)) : undefined, engineDist),
      };
    }
    if (isTableSource(source)) {
      return {
        [PREVIEW.main]: tableMainModule({ ui: rooted(uiFile) }),
        [PREVIEW.form]: tableModule(source),
        [PREVIEW.css]: previewCss(css ? rooted(path.join(projectRoot, css)) : undefined, engineDist),
      };
    }
    const api = loaded.config.apis[source.form.operation.api] ?? loaded.config.apis[loaded.config.defaultApi];
    const conventions = api ? path.resolve(projectRoot, api.conventions) : undefined;
    return {
      [PREVIEW.main]: mainModule({ ui: rooted(uiFile), conventions: conventions && existsSync(conventions) ? rooted(conventions) : undefined }),
      [PREVIEW.form]: formModule(source, buildFixtures(source.form)),
      [PREVIEW.css]: previewCss(css ? rooted(path.join(projectRoot, css)) : undefined, engineDist),
    };
  };

  const hasConfig = ["ts", "mts", "js", "mjs", "cjs", "cts"].some((ext) => existsSync(path.join(projectRoot, `vite.config.${ext}`)));
  const server = await vite.createServer({
    root: projectRoot,
    // The project's own config brings its plugins (Tailwind, React) and aliases. A project
    // without one (Next.js) gets its tsconfig aliases; its PostCSS config is picked up by Vite.
    ...(hasConfig
      ? {}
      : {
          configFile: false,
          resolve: { alias: tsAliases(projectRoot).map((alias) => ({ find: alias.prefix, replacement: alias.dir })) },
          // Compile JSX for the browser whatever tsconfig says (Next.js sets `jsx: preserve`).
          ...(vite.rolldownVersion ? { oxc: { jsx: { runtime: "automatic" } } } : { esbuild: { jsx: "automatic" } }),
        }),
    server: { port: options.port ?? 4400, strictPort: false, host: "127.0.0.1", open: false },
    clearScreen: false,
    logLevel: options.quiet ? "silent" : "warn",
    optimizeDeps: { include: ["react", "react-dom/client"] },
    plugins: [
      {
        name: "ftg-preview",
        resolveId(id: string) {
          return id in modules() ? id : undefined;
        },
        load(id: string) {
          return modules()[id];
        },
        configureServer(dev: ViteServer) {
          dev.middlewares.use((req, res, next) => {
            const url = (req.url ?? "").split("?")[0] ?? "";
            if (!url.endsWith(PREVIEW.page)) return next();
            dev
              .transformIndexHtml(req.url ?? PREVIEW.page, pageHtml(source.title, dev.config.base))
              .then((html) => {
                res.statusCode = 200;
                res.setHeader("content-type", "text/html; charset=utf-8");
                res.end(html);
              })
              .catch(next);
          });
        },
      },
    ],
  });

  await server.listen();
  const local = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${options.port ?? 4400}/`;
  return {
    url: `${local.replace(/\/$/, "")}${PREVIEW.page}`,
    ...(css ? { css } : {}),
    update(next) {
      source = next;
      // The page app differs between a form and a table, so both modules are refreshed.
      for (const id of [PREVIEW.form, PREVIEW.main]) {
        const module = server.moduleGraph.getModuleById(id);
        if (module) server.moduleGraph.invalidateModule(module as never);
      }
      server.ws.send({ type: "full-reload" });
    },
    close: () => server.close(),
  };
}
