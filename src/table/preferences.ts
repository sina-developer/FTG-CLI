import type { TableDef } from "../core/table-types";
import type { TableLayout } from "../table-features/types";

/** How one person arranged one table: hidden columns, order, widths, pinned columns, density. */
export type TablePreferences = TableLayout;

const key = (table: TableDef) => `ftg.table.${table.id}`;

/** The layout the schema describes, before anyone changed it. */
export function defaultPreferences(table: TableDef): TablePreferences {
  return {
    hidden: table.columns.filter((column) => column.hidden).map((column) => column.name),
    order: table.columns.map((column) => column.name),
    widths: {},
    pinned: table.columns.filter((column) => column.pinned).map((column) => column.name),
    density: table.density,
  };
}

/**
 * Stored preferences fitted to the table as it is now: columns that no longer exist are
 * dropped, and columns added since are placed where the schema puts them.
 */
export function reconcile(table: TableDef, stored: Partial<TablePreferences> | undefined): TablePreferences {
  const defaults = defaultPreferences(table);
  if (!stored || typeof stored !== "object") return defaults;
  const names = new Set(defaults.order);
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && names.has(entry)) : undefined);
  const kept = strings(stored.order) ?? [];
  const order = [...kept];
  defaults.order.forEach((name, index) => {
    if (!order.includes(name)) order.splice(Math.min(index, order.length), 0, name);
  });
  const widths: Record<string, number> = {};
  for (const [name, width] of Object.entries(stored.widths ?? {})) {
    if (names.has(name) && typeof width === "number" && width > 0) widths[name] = width;
  }
  return {
    hidden: strings(stored.hidden) ?? defaults.hidden,
    order,
    widths,
    pinned: strings(stored.pinned) ?? defaults.pinned,
    density: stored.density === "compact" || stored.density === "comfortable" ? stored.density : defaults.density,
  };
}

export function loadPreferences(table: TableDef): TablePreferences {
  try {
    const raw = window.localStorage.getItem(key(table));
    return reconcile(table, raw ? (JSON.parse(raw) as Partial<TablePreferences>) : undefined);
  } catch {
    // Storage can be blocked or hold something unreadable; the table still works with defaults.
    return defaultPreferences(table);
  }
}

export function savePreferences(table: TableDef, preferences: TablePreferences): void {
  try {
    const defaults = defaultPreferences(table);
    if (JSON.stringify(preferences) === JSON.stringify(defaults)) window.localStorage.removeItem(key(table));
    else window.localStorage.setItem(key(table), JSON.stringify(preferences));
  } catch {
    // Not being able to remember the layout is not an error worth showing.
  }
}

export function isDefault(table: TableDef, preferences: TablePreferences): boolean {
  return JSON.stringify(preferences) === JSON.stringify(defaultPreferences(table));
}
