# Adding a table feature

A table is assembled from named features, the same way a form is assembled from widgets. A feature is something the table offers: a toolbar item, a footer, a bar, or a behavior. Each table lists the ones it uses, chosen in the CLI when the table is generated:

```ts
features: [{ name: "search" }, { name: "filters" }, { name: "view" }, { name: "pagination" }],
```

New ones are added one at a time, each in a minor release, and projects that upgrade keep working without changes.

## What exists

| Name | Where | What it does |
| --- | --- | --- |
| `search` | Toolbar | One box that searches the whole list |
| `column-search` | Toolbar | A search box with a column picker: everything, or one column |
| `filters` | Toolbar | A control per filter the API offers, and "Clear filters" |
| `view` | Toolbar | Show and hide columns, compact rows, reset layout |
| `refresh` | Toolbar | Loads the list again |
| `export` | Toolbar | Downloads the rows on screen as CSV |
| `create` | Toolbar | A "New" button that opens the page of the create form |
| `bulk-actions` | Bar above the table | Actions for the selected rows |
| `pagination` | Footer | Rows per page, the range, previous and next |
| `row-count` | Footer | How many rows there are, or are loaded so far |
| `column-resize` | Behavior | Drag a column edge to resize it |
| `column-reorder` | Behavior | Move a column from its header menu |
| `column-pin` | Behavior | Keep a column in place while the rest scroll |
| `row-selection` | Behavior | A checkbox per row |
| `virtual-scroll` | Behavior | One long list; only the rows in view are drawn |

Filters and searches go on the toolbar. Nothing is drawn inside header cells by the built-in features.

## How a feature is built

```
src/table-features/saved-views/
  meta.ts        # data only: name, slot, default, when it is available, terminal sketch
  feature.tsx    # the React component (not needed for a behavior)
```

They are separate because the CLI reads `meta.ts` and must not load React.

| `meta.ts` field | Meaning |
| --- | --- |
| `name` | What tables write in `features`. Permanent once released |
| `since` | The version that introduced it |
| `title`, `description` | Shown in the CLI's feature picker |
| `slot` | `toolbar-start`, `toolbar-end`, `above`, `footer`, `header-row` or `behavior` |
| `group` | Heading in the picker: Toolbar, Columns, Rows or Footer |
| `default` | Ticked by default when a table is generated |
| `available(query)` | Return a reason string when the endpoint cannot support it. The CLI then shows the reason and leaves it out, and `ftg validate` rejects it |
| `conflicts` | Features that cannot be on together with it |
| `sketch` | Short text for the terminal sketch |

The component receives `runtime` and the feature's `options`. `runtime` has everything a feature can read and do:

- the rows on screen, the total, whether it is loading, `refetch()`;
- the view state (`page`, `size`, `sort`, `search`, `filters`, `columns`) and `setState(patch)`;
- the user's layout (hidden columns, order, widths, pinned, density), `setLayout`, `resetLayout`;
- visible and all columns, selected rows, `clearSelection()`, `runAction(action, rows)`;
- `ui` (the injected kit), `t`, `locale`, `direction`, `has(name)`.

## Steps

```bash
npm run table-feature:new -- saved-views toolbar-end
```

This creates the folder, registers both halves (`src/table-features/metas.ts`, `components.ts`) and adds the name to `manifest.json`. Then:

1. Fill in `meta.ts`, and `feature.tsx` unless it is a behavior.
2. For a behavior, read the flag where it applies in `src/table/FtgTable.tsx` with `has("your-name")`.
3. Add its texts to `src/form/messages.ts` (English and Persian).
4. Add a case to `tests/table.test.tsx`.
5. `npm test`. Bump the minor version in `package.json` and `src/core/version.ts`, and add a `CHANGELOG.md` entry.

## Rules for the component

- Draw only with `runtime.ui` and Tailwind token utilities. No imports from a UI kit.
- Change what is shown only through `setState` and `setLayout`. Do not fetch: the table owns the request.
- Never offer what the API cannot do. Say so in `available` instead of hiding it at runtime.
- Put filters and searches on the toolbar, not inside header cells.

## Backward compatibility

The same rules as widgets ([adding-a-widget.md](adding-a-widget.md)): add, never remove or rename; new keys on `TableRuntime`, `TableDef` and `TableFeatureMeta` are optional. `src/table-features/manifest.json` lists every released feature, and `tests/table-cli.test.ts` fails if one disappears. A table that names a feature the installed package does not have logs an error and draws without it.

Cell types (`text`, `number`, `money`, `date`, `datetime`, `badge`, `boolean`, `email`, `link`, `list`) follow the same rules; they live in `src/cells/metas.ts` and `src/table/cells.tsx`.

## A project-only feature

```tsx
// src/ftg/registry/index.ts
import type { TableFeatureComponent } from "ftg/table";

const SavedViews: TableFeatureComponent = ({ runtime }) => {
  /* … */
};

export const tableFeatures = { "saved-views": SavedViews };
```

```ts
// ftg.config.ts
registry: { tableFeatures: ["saved-views"] },
```

Pass `tableFeatures` to `<FtgProvider>` and list it on a table: `{ name: "saved-views", options: { slot: "toolbar-end" } }`. A project name cannot replace a built-in one.
