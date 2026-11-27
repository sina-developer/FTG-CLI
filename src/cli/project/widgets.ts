import { metasFor } from "../../widgets/metas";
import type { WidgetMeta } from "../../widgets/types";

// The CLI works on one project per run. Its config says which widget names the project draws
// itself (`registry.widgets`); a built-in that was added later under one of those names stands
// aside, so nothing here applies the built-in's metadata to the project's widget.
let own: string[] = [];

/** Called when the project's config is loaded. */
export function setProjectWidgets(names: readonly string[] | undefined): void {
  own = [...(names ?? [])];
}

/** The built-in widget metas this project sees, by name. */
export function projectMetas(): Record<string, WidgetMeta> {
  return metasFor(own);
}

/** The same, in registry order: the list the generator picks from. */
export function projectMetaList(): WidgetMeta[] {
  return Object.values(metasFor(own));
}
