import type { FieldDef, FieldView, FormDef, SectionView } from "../../core/types";
import { widgetMetaByName } from "../../widgets/metas";

/**
 * A layout preset only arranges the View: how many columns, and whether the fields are
 * split into sections shown one under another, as tabs, or as wizard steps.
 * Names are stable; they are recorded in `*.source.json` and accepted by `--layout`.
 */
export type LayoutPreset = {
  name: string;
  title: string;
  description: string;
  layout: FormDef["layout"]["type"];
  columns: number;
  /** Split fields into "main" (required) and "details" (optional) sections. */
  split: boolean;
};

export const layoutPresets: LayoutPreset[] = [
  { name: "single", title: "Single column", description: "One field per row. Best for short forms and narrow drawers.", layout: "grid", columns: 1, split: false },
  { name: "two-column", title: "Two columns", description: "Two fields per row on wide screens, one on phones.", layout: "grid", columns: 2, split: false },
  { name: "sections", title: "Sections", description: "Required fields first, optional ones in a second titled section.", layout: "grid", columns: 2, split: true },
  { name: "tabs", title: "Tabs", description: "The same two groups as tabs. Good for long forms edited often.", layout: "tabs", columns: 2, split: true },
  { name: "wizard", title: "Wizard", description: "The same two groups as steps, each validated before moving on.", layout: "wizard", columns: 1, split: true },
];

export const defaultLayout = "two-column";

export function findPreset(name: string): LayoutPreset | undefined {
  return layoutPresets.find((preset) => preset.name === name);
}

/** Arranges field views into sections for a preset. `prefix` namespaces the section title keys. */
export function arrange(
  views: FieldView[],
  fields: Record<string, FieldDef>,
  preset: LayoutPreset,
  prefix: string,
): { sections: SectionView[]; messages: Record<string, string> } {
  const messages: Record<string, string> = {};
  const sized = views.map((view) =>
    // Multi-line inputs and grids of lines take the full row.
    (view.widget === "textarea" || view.widget === "line-items") && preset.columns > 1 ? { ...view, span: preset.columns } : view,
  );
  const drawn = (view: FieldView) => !widgetMetaByName[view.widget]?.hidden;
  const main = sized.filter((view) => !drawn(view) || fields[view.name]?.required);
  const details = sized.filter((view) => drawn(view) && !fields[view.name]?.required);

  if (!preset.split || details.length === 0 || main.filter(drawn).length === 0) {
    return { sections: [{ id: "main", fields: sized }], messages };
  }

  const title = (id: string, text: string) => {
    const key = `${prefix}.section.${id}`;
    messages[key] = text;
    return { key, default: text };
  };
  return {
    sections: [
      { id: "main", title: title("main", "Main information"), fields: main },
      { id: "details", title: title("details", "Additional details"), fields: details },
    ],
    messages,
  };
}
