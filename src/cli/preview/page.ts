import { initialValues } from "../../core/form-values";
import type { TableDef } from "../../core/table-types";
import type { FormDef } from "../../core/types";
import { PACKAGE_NAME } from "../../core/version";
import { projectMetas } from "../project/widgets";
import { buildRecord } from "../gen/fixtures";

/** Module ids the preview server answers itself. Nothing is written into the project. */
export const PREVIEW = {
  page: "/__ftg_preview",
  main: "/@ftg-preview/main.js",
  form: "/@ftg-preview/form.js",
  css: "/@ftg-preview/preview.css",
} as const;

/**
 * What the preview shows:
 * - `file`: a form that exists in the project. Imported from disk, so edits appear live.
 * - `inline`: a form that is not written yet (a layout being tried in `ftg create`).
 */
export type PreviewSource =
  | { kind: "file"; title: string; form: FormDef; importPath: string }
  | { kind: "inline"; title: string; form: FormDef }
  | { kind: "file"; title: string; table: TableDef; importPath: string }
  | { kind: "inline"; title: string; table: TableDef }
  /** Every input type on one page. `projectWidgets` are the names the project registered, which only its own app can draw. */
  | { kind: "gallery"; title: string; projectWidgets: string[] };

export type GallerySource = Extract<PreviewSource, { kind: "gallery" }>;
export const isGallerySource = (source: PreviewSource): source is GallerySource => source.kind === "gallery";

export const isTableSource = (source: PreviewSource): source is Extract<PreviewSource, { table: TableDef }> => "table" in source;

export type PreviewFixtures = {
  /** The record an edit form loads. */
  record?: Record<string, unknown>;
  params: Record<string, string>;
  /** Stand-in choices per data source name. */
  dataSources: Record<string, { value: string; label: string }[]>;
  successStatus: number;
  errorStatus: number;
  /** The field the simulated server error lands on. */
  errorField?: string;
};

/** Sample data for a form, the same values the generated tests use. */
export function buildFixtures(form: FormDef): PreviewFixtures {
  const operation = form.operation;
  const views = form.sections.flatMap((section) => section.fields);
  const metas = projectMetas();
  const drawn = views.filter((view) => !metas[view.widget]?.hidden);
  const isEdit = operation.kind !== "create";
  const record = isEdit ? buildRecord(form.model, operation) : undefined;
  const values = initialValues(views, operation, record, undefined, metas);
  const dataSources: PreviewFixtures["dataSources"] = {};
  for (const view of drawn) {
    if (!view.dataSource) continue;
    const current = values[view.name];
    const first = current === "" || current === null || current === undefined ? "1" : String(current);
    dataSources[view.dataSource] = [first, "2", "3"].map((value, index) => ({ value, label: `Sample option ${index + 1}` }));
  }
  return {
    ...(record ? { record } : {}),
    params: Object.fromEntries([...operation.path.matchAll(/\{(\w+)\}/g)].map((match) => [match[1] as string, "1"])),
    dataSources,
    successStatus: operation.kind === "create" ? 201 : 200,
    errorStatus: operation.validationErrorStatus?.[0] ?? 422,
    ...(drawn[0] ? { errorField: drawn[0].name } : {}),
  };
}

export function pageHtml(title: string, base: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>ftg preview · ${title.replace(/[<>&]/g, "")}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="${base}${PREVIEW.main.slice(1)}"></script>
  </body>
</html>
`;
}

/** The form under preview and its sample data, as a module. */
export function formModule(source: Extract<PreviewSource, { form: FormDef }>, fixtures: PreviewFixtures): string {
  const meta = `export const fixtures = ${JSON.stringify(fixtures, null, 2)};\nexport const title = ${JSON.stringify(source.title)};\n`;
  if (source.kind === "inline") return `export const form = ${JSON.stringify(source.form, null, 2)};\n${meta}`;
  // Whatever the file exports under whatever name: the form is the export that has sections and an operation.
  return `import * as exported from ${JSON.stringify(source.importPath)};
export const form = Object.values(exported).find((value) => value && typeof value === "object" && "sections" in value && "operation" in value);
${meta}`;
}

/** The project's own stylesheet (its Tailwind setup and theme), plus the engine's classes. */
export function previewCss(userCss: string | undefined, engineDist: string): string {
  return `${userCss ? `@import ${JSON.stringify(userCss)};` : '@import "tailwindcss";'}
@source ${JSON.stringify(engineDist)};
`;
}

/**
 * The preview app. Plain JavaScript without JSX on purpose: it must run in any project's Vite
 * setup without depending on how that project compiles its own components.
 */
export function mainModule(imports: { ui: string; conventions?: string }): string {
  return `import { createElement as h, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FtgForm, FtgProvider } from "${PACKAGE_NAME}/form";
import { validationErrorBody } from "${PACKAGE_NAME}/testing";
import "${PREVIEW.css}";
import { ui } from ${JSON.stringify(imports.ui)};
${imports.conventions ? `import conventions from ${JSON.stringify(imports.conventions)};` : "const conventions = undefined;"}
import { fixtures, form, title } from "${PREVIEW.form}";

const bar = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "16px", padding: "8px 16px", font: "12px/1.4 system-ui, sans-serif", borderBottom: "1px solid color-mix(in srgb, currentColor 15%, transparent)" };
const toggle = { display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" };
const panel = { margin: "0 auto", maxWidth: "720px", padding: "0 24px 24px", font: "12px/1.5 ui-monospace, monospace" };
const pre = { margin: "4px 0 12px", padding: "8px 12px", overflowX: "auto", borderRadius: "6px", background: "color-mix(in srgb, currentColor 6%, transparent)" };

function Toggle({ label, checked, onChange }) {
  return h("label", { style: toggle }, h("input", { type: "checkbox", checked, onChange: (event) => onChange(event.target.checked) }), label);
}

function App() {
  const [requests, setRequests] = useState([]);
  const [reject, setReject] = useState(false);
  const [dark, setDark] = useState(false);
  const [rtl, setRtl] = useState(false);
  const [round, setRound] = useState(0);
  const rejectRef = useRef(reject);
  rejectRef.current = reject;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dir = rtl ? "rtl" : "ltr";
  }, [dark, rtl]);

  // A stand-in backend: no network, no service worker. It answers the way the spec says the API does.
  const api = useMemo(
    () => ({
      conventions,
      request: async ({ method, path, body }) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (method === "GET") return { status: 200, data: fixtures.record ?? {} };
        const rejected = rejectRef.current && fixtures.errorField;
        const status = rejected ? fixtures.errorStatus : fixtures.successStatus;
        setRequests((list) => [{ method, path, body, status }, ...list].slice(0, 5));
        if (rejected) return { status, data: validationErrorBody(conventions, [{ field: fixtures.errorField, message: "Rejected by the server (simulated)" }]) };
        return { status, data: { ...fixtures.record, ...body } };
      },
    }),
    [],
  );
  const dataSources = useMemo(() => Object.fromEntries(Object.entries(fixtures.dataSources).map(([name, options]) => [name, async () => options])), []);

  if (!form) return h("p", { style: { padding: "24px", font: "14px system-ui" } }, "ftg preview: this file does not export a form.");

  return h(
    "div",
    { "data-ftg-preview": form.id },
    h(
      "div",
      { style: bar },
      h("strong", null, "ftg preview"),
      h("span", null, title),
      h("span", null, form.operation.method + " " + form.operation.path),
      h(Toggle, { label: "Dark", checked: dark, onChange: setDark }),
      h(Toggle, { label: "RTL", checked: rtl, onChange: setRtl }),
      h(Toggle, { label: "Server rejects the submit", checked: reject, onChange: setReject }),
      h("button", { type: "button", onClick: () => setRound((value) => value + 1), style: { font: "inherit", cursor: "pointer" } }, "Reset form"),
    ),
    h(
      "main",
      { style: { margin: "0 auto", maxWidth: "720px", padding: "24px" } },
      h(
        FtgProvider,
        { ui, apis: { [form.operation.api]: api }, dataSources },
        h(FtgForm, { key: round, form, params: fixtures.params }),
      ),
    ),
    h(
      "div",
      { style: panel, "data-ftg-preview-requests": requests.length },
      requests.length === 0
        ? h("p", { style: { opacity: 0.6 } }, "Submit the form to see the request it sends. Nothing leaves this page.")
        : requests.map((request, index) =>
            h(
              "div",
              { key: requests.length - index },
              h("div", null, request.method + " " + request.path + " → " + request.status),
              h("pre", { style: pre }, JSON.stringify(request.body, null, 2)),
            ),
          ),
    ),
  );
}

createRoot(document.getElementById("root")).render(h(App));
`;
}

/** What the gallery page needs to know about the project. */
export function galleryModule(source: GallerySource): string {
  return `export const title = ${JSON.stringify(source.title)};\nexport const projectWidgets = ${JSON.stringify(source.projectWidgets)};\n`;
}

/**
 * The preview app for the input gallery: every input type the package has, drawn with the
 * project's components and stylesheet. The page itself is the package's gallery component.
 */
export function galleryMainModule(imports: { ui: string }): string {
  return `import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { FtgProvider } from "${PACKAGE_NAME}/form";
import { FtgGallery } from "${PACKAGE_NAME}/gallery";
import "${PREVIEW.css}";
import { ui } from ${JSON.stringify(imports.ui)};
import { projectWidgets, title } from "${PREVIEW.form}";

const bar = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "16px", padding: "8px 16px", font: "12px/1.4 system-ui, sans-serif", borderBottom: "1px solid color-mix(in srgb, currentColor 15%, transparent)" };
const toggle = { display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" };
const note = { margin: "0 auto", maxWidth: "1200px", padding: "12px 24px 0", font: "12px/1.5 system-ui, sans-serif", opacity: 0.75 };

function Toggle({ label, checked, onChange }) {
  return h("label", { style: toggle }, h("input", { type: "checkbox", checked, onChange: (event) => onChange(event.target.checked) }), label);
}

function App() {
  const [dark, setDark] = useState(false);
  const [rtl, setRtl] = useState(false);
  const [persian, setPersian] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dir = rtl ? "rtl" : "ltr";
  }, [dark, rtl]);

  return h(
    "div",
    { "data-ftg-preview": "inputs" },
    h(
      "div",
      { style: bar },
      h("strong", null, "ftg preview"),
      h("span", null, title),
      h(Toggle, { label: "Dark", checked: dark, onChange: setDark }),
      h(Toggle, { label: "RTL", checked: rtl, onChange: setRtl }),
      h(Toggle, { label: "Persian texts", checked: persian, onChange: setPersian }),
    ),
    projectWidgets.length > 0
      ? h("p", { style: note, "data-ftg-preview-note": projectWidgets.length }, "This page shows the input types of the package. Your own (" + projectWidgets.join(", ") + ") are drawn by components only your app has: to see them here too, render the FtgGallery component from ${PACKAGE_NAME}/gallery inside your own FtgProvider.")
      : null,
    h("main", { style: { margin: "0 auto", maxWidth: "1200px", padding: "24px" } }, h(FtgProvider, { ui, locale: persian ? "fa" : "en" }, h(FtgGallery))),
  );
}

createRoot(document.getElementById("root")).render(h(App));
`;
}

/** The table under preview, as a module. */
export function tableModule(source: Extract<PreviewSource, { table: TableDef }>): string {
  const meta = `export const title = ${JSON.stringify(source.title)};\n`;
  if (source.kind === "inline") return `export const table = ${JSON.stringify(source.table, null, 2)};\n${meta}`;
  return `import * as exported from ${JSON.stringify(source.importPath)};
export const table = Object.values(exported).find((value) => value && typeof value === "object" && "columns" in value && "query" in value);
${meta}`;
}

/**
 * The preview app for a table. It serves generated rows from a stand-in backend that pages,
 * sorts and filters the way the table's api definition says the real one does, and shows each
 * request the table makes.
 */
export function tableMainModule(imports: { ui: string }): string {
  return `import { createElement as h, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/react";
import { FtgProvider } from "${PACKAGE_NAME}/form";
import { FtgTable } from "${PACKAGE_NAME}/table";
import { createSampleApi, sampleDataSources } from "${PACKAGE_NAME}/testing";
import "${PREVIEW.css}";
import { ui } from ${JSON.stringify(imports.ui)};
import { table, title } from "${PREVIEW.form}";

const bar = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "16px", padding: "8px 16px", font: "12px/1.4 system-ui, sans-serif", borderBottom: "1px solid color-mix(in srgb, currentColor 15%, transparent)" };
const toggle = { display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" };
const panel = { padding: "0 24px 24px", font: "12px/1.6 ui-monospace, monospace" };
const ROW_COUNTS = [25, 250, 10000];

function Toggle({ label, checked, onChange }) {
  return h("label", { style: toggle }, h("input", { type: "checkbox", checked, onChange: (event) => onChange(event.target.checked) }), label);
}

function App() {
  const [dark, setDark] = useState(false);
  const [rtl, setRtl] = useState(false);
  const [rows, setRows] = useState(250);
  const [requests, setRequests] = useState([]);
  const [went, setWent] = useState("");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dir = rtl ? "rtl" : "ltr";
  }, [dark, rtl]);

  // A new number of rows is a new backend with its own cache; nothing leaves this page.
  const client = useMemo(() => new QueryClient(), [rows]);
  const api = useMemo(
    () => (table ? createSampleApi([table], { rows, onRequest: (request) => setRequests((list) => [request.method + " " + request.path, ...list].slice(0, 6)) }) : null),
    [rows],
  );

  // Filters that load their choices get the records the sample rows point at.
  const dataSources = useMemo(() => (table ? sampleDataSources([table]) : {}), []);

  if (!table) return h("p", { style: { padding: "24px", font: "14px system-ui" } }, "ftg preview: this file does not export a table.");
  if (!ui.TableRow || !ui.DropdownMenu) {
    return h("p", { style: { padding: "24px", font: "14px system-ui" } }, "ftg preview: ftg.ui.ts does not provide the components tables draw with. Run ftg generate table again to see what to add.");
  }

  return h(
    "div",
    { "data-ftg-preview": table.id },
    h(
      "div",
      { style: bar },
      h("strong", null, "ftg preview"),
      h("span", null, title),
      h("span", null, table.query.method + " " + table.query.path),
      h(Toggle, { label: "Dark", checked: dark, onChange: setDark }),
      h(Toggle, { label: "RTL", checked: rtl, onChange: setRtl }),
      h(
        "label",
        { style: toggle },
        "Sample rows",
        h("select", { value: rows, onChange: (event) => setRows(Number(event.target.value)), style: { font: "inherit" }, "aria-label": "Sample rows" }, ROW_COUNTS.map((count) => h("option", { key: count, value: count }, count.toLocaleString()))),
      ),
    ),
    h(
      "main",
      { style: { padding: "24px" } },
      h(
        QueryClientProvider,
        { client },
        h(NuqsAdapter, null, h(FtgProvider, { ui, apis: { [table.query.api]: api }, dataSources, navigate: (href) => setWent(href) }, h(FtgTable, { key: rows, table }))),
      ),
    ),
    h(
      "div",
      { style: panel, "data-ftg-preview-requests": requests.length },
      went ? h("div", null, "The table would open: " + went) : null,
      requests.length === 0
        ? h("p", { style: { opacity: 0.6 } }, "The requests the table makes show up here. Nothing leaves this page.")
        : requests.map((request, index) => h("div", { key: requests.length - index, style: { opacity: index === 0 ? 1 : 0.55 } }, request)),
    ),
  );
}

createRoot(document.getElementById("root")).render(h(App));
`;
}
