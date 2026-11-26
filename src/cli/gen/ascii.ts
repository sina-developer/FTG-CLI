import type { FieldDef, SectionView } from "../../core/types";
import { widgetMetaByName } from "../../widgets/metas";
import type { FormView } from "./form";

const CELL = 26;

function pad(text: string, width: number): string {
  // Array.from counts code points, so box and bullet characters keep their column.
  const length = Array.from(text).length;
  return length >= width ? Array.from(text).slice(0, width).join("") : text + " ".repeat(width - length);
}

function grid(section: SectionView, fields: Record<string, FieldDef>, columns: number): string[] {
  const lines: string[] = [];
  const drawn = section.fields.filter((view) => !widgetMetaByName[view.widget]?.hidden);
  let row: typeof drawn = [];
  let used = 0;

  const flush = () => {
    if (row.length === 0) return;
    lines.push(row.map((view) => pad(`${view.label.default}${fields[view.name]?.required ? " *" : ""}`, CELL)).join(""));
    lines.push(row.map((view) => pad(widgetMetaByName[view.widget]?.sketch ?? "[ … ]", CELL)).join(""));
    lines.push("");
    row = [];
    used = 0;
  };

  for (const view of drawn) {
    const span = Math.min(view.span ?? 1, columns);
    if (used + span > columns) flush();
    row.push(view);
    used += span;
  }
  flush();
  return lines;
}

/** A terminal sketch of a form layout, for choosing a preset where no browser is available. */
export function sketchForm(view: FormView, fields: Record<string, FieldDef>, title: string): string {
  const columns = view.layout.columns;
  const width = CELL * columns;
  const body: string[] = [];
  const sections = view.sections;
  const paged = view.layout.type !== "grid" && sections.length > 1;

  if (paged && view.layout.type === "tabs") {
    body.push(sections.map((section, index) => (index === 0 ? `[ ${section.title?.default} ]` : `  ${section.title?.default}  `)).join(""));
    body.push("─".repeat(width));
    body.push(...grid(sections[0] as SectionView, fields, columns));
  } else if (paged && view.layout.type === "wizard") {
    body.push(`Step 1 of ${sections.length} · ${sections[0]?.title?.default ?? ""}`);
    body.push(sections.map((_, index) => (index === 0 ? "●" : "○")).join("──"));
    body.push("");
    body.push(...grid(sections[0] as SectionView, fields, columns));
  } else {
    for (const section of sections) {
      if (section.title) {
        body.push(section.title.default);
        body.push("─".repeat(Array.from(section.title.default).length));
      }
      body.push(...grid(section, fields, columns));
    }
  }

  const button = paged && view.layout.type === "wizard" ? "[ Next ]" : `[ ${view.submit.label.default} ]`;
  body.push(" ".repeat(Math.max(0, width - Array.from(button).length - 2)) + button);

  const inner = Math.max(width, Array.from(title).length + 4, ...body.map((line) => Array.from(line).length));
  const top = `┌─ ${title} ${"─".repeat(Math.max(0, inner - Array.from(title).length - 1))}┐`;
  const lines = body.map((line) => `│ ${pad(line, inner)} │`);
  return [top, `│ ${" ".repeat(inner)} │`, ...lines, `└${"─".repeat(inner + 2)}┘`].join("\n");
}
