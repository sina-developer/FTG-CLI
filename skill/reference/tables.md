# Tables

## Files of one table

```
src/features/list-users/
  api/list-users.api.gen.ts      the list endpoint: paging, sorting, filters, where the rows are. Never edit
  api/list-users.api.ts          extendQuery(listUsersApiGen, { … })
  model/list-users.table.ts      defineTable({ … })   columns, filters, row actions, features. Edit this
  ui/list-users-table.tsx        <ListUsersTable>
  ui/list-users-table.test.tsx
  index.ts
```

Everything about how the endpoint behaves (page parameter names, first page 0 or 1, sortable fields, filter parameters, the path to the rows and the total, the delete and update endpoints) is read from the spec into the `.api.gen.ts`. If the table asks the API for the wrong thing, fix the spec or override in `list-users.api.ts`; do not patch requests in a component.

A table file that calls `fromTemplate(` instead of `defineTable(` is on a template: it lists its `columns`, `filters` and `empty` text, and its column order, features, row actions and page size come from the template. See [templates.md](templates.md) before changing those.

## The table schema

```ts
export const listUsersTable = defineTable({
  format: 1,
  id: "user.list",
  model: userModel,
  query: listUsersApi,
  columns: [
    { name: "name", cell: "text", header: { key: "user.field.name", default: "Name" }, width: 240, pinned: true },
    { name: "status", cell: "badge", header: …, choices: [{ value: "active", label: … }], groupable: true },
    { name: "country", path: "country.name", cell: "text", header: … },
    { name: "salary", cell: "money", header: …, aggregate: "sum" },
    { name: "createdAt", cell: "datetime", header: …, hidden: true },
  ],
  filters: [{ name: "status", control: "select", label: …, choices: […] }],
  rowActions: [
    { id: "edit", label: …, kind: "navigate", to: "/users/{id}/edit" },
    { id: "delete", label: …, kind: "delete", destructive: true, bulk: true },
  ],
  features: [{ name: "filters" }, { name: "view" }, { name: "pagination" }],
  pageSizes: [10, 20, 50, 100],
  pageSize: 20,
  defaultSort: "-createdAt",
  density: "comfortable",
  empty: { title: …, description: … },
});
```

- **Cells:** `text`, `number`, `money`, `date`, `datetime`, `badge` (enums), `boolean`, `email`, `link`, `list` (a list of references or values: `tags`; `options.label` is the key to show). `path` shows a nested value (`country.name`). `hidden: true` starts the column switched off.
- **Filters** must be query parameters of the endpoint (`query.filters`). A filter the API does not have cannot be added here. A filter by another record (`categoryId`) is a `select` with `dataSource: "category.options"`: the same data source the form field uses ([wiring.md](wiring.md)).
- **The Edit action** navigates to `to`; change it to the app's real route. It needs `navigate` on the provider.
- **Remove a line from `features` to switch a feature off.** To switch one on, add it here or generate again with `--features`.

## Features

| Name | What it adds | Needs |
| --- | --- | --- |
| `search` | A search box | A search parameter on the endpoint, or the whole list in the browser |
| `filters` | A control per filter on the toolbar | Filter parameters on the endpoint |
| `column-search` | A search box with a column picker | A text filter per column, or the whole list |
| `view` | Show/hide columns, compact rows, reset layout | — |
| `refresh` | A reload button | — |
| `create` | A "New" button that goes to `options.to` (`/posts/new`) | A `POST` on the list's path, and `navigate` on the provider |
| `export` | CSV of what is loaded | — |
| `column-resize`, `column-reorder`, `column-pin` | Column tools, remembered per user | — |
| `row-selection` | Checkboxes | — |
| `bulk-actions` | A bar for actions with `bulk: true` | `row-selection` |
| `pagination` | Pages and page size | Conflicts with `virtual-scroll` |
| `virtual-scroll` | One long scrolling list; a paged API is loaded as the user scrolls. `options: { height: 560 }` | Conflicts with `pagination` |
| `row-count` | "135 rows" | — |
| `totals` | A totals row | A column with `aggregate`. `options: { of: "roots" \| "leaves" \| "all" }` in a tree |
| `grouping` | "Group by" and "Then by" menus, collapsible groups with counts and totals, one level inside the other. `options: { by: "status" or ["region", "status"], collapsed }` | The whole list (an unpaged endpoint) and a column with `groupable: true` |
| `tree` | Rows nested under parents. `options: { children: "children" }` or `{ parent: "parentId" }`, `expand: 1`. With `load: "/accounts/{id}/children"` (and `hasChildren: "<field>"`) a parent's rows are fetched when it is first opened | Rows that hold their children or name their parent, or an endpoint for the rows under a row (`query.children`). Conflicts with `grouping`, `pivot` |
| `pivot` | A summary view: one column down the side, one across the top; either side can name two (`rows: ["region", "channel"]`). `options: { on, rows, columns, value }` | The whole list and two `groupable` columns |
| `row-expand` | A panel under a row. `options: { columns: [...], slot: "user.history", height }` | — |
| `row-edit` | A pencil per row; cells become inputs | A `PUT` or `PATCH` endpoint for one row. Conflicts with `batch-edit` |
| `batch-edit` | "Edit rows": every row is inputs; changes are reviewed and saved together, in one request when the API has an endpoint for that (`query.bulkUpdate`), one by one otherwise | Same as `row-edit` |

Why some are refused: grouping, pivot and totals of a paged endpoint would describe one page as if it were everything. The CLI says so (`TABLE_FEATURE_UNAVAILABLE`); tell the user rather than computing over a single page. (`totals` is allowed on a paged endpoint and labels itself "Total of this page", unless the API returns totals for the whole list: `query.response.totalsPath`.)

Read from the spec into the table's `*.api.gen.ts`, never to be written by hand there: `create` (a `POST` on the list), `children` (the rows under a row), `bulkUpdate` (a `PATCH`/`PUT` on the list with a list of rows), `response.totalsPath`. To set one the spec does not show, use the override file (`<feature>.api.ts`).

While editing, arrow keys move between cells (Alt with an arrow always moves). A `409`/`412` on a row save offers "Load the latest" and "Save mine anyway". Unsaved changes make the browser ask before the page is left. Which groups, parents and details are open is part of the URL.

Any table with more than 200 rows to draw windows itself, with or without `virtual-scroll`.

## Editing rows (`row-edit`, `batch-edit`)

The generator writes an `edit` block into the table (`edit: { operation: listUsersEditApiGen, fields: [...] }`) and the endpoint description into the api file. Do not write that block by hand: generate with the feature. Rows are validated by the model and saved through `PATCH` when the API has one (only changed cells are sent), `PUT` otherwise.

## What the user can change themselves

Column widths, order, hidden and pinned columns and density are remembered per table id in the browser. Page, sort, search, filters, the group column and the pivot are in the URL. For a table inside a dialog pass `urlState={false}`; for two tables on one page give each a `urlPrefix`.

## `<FtgTable>` props

| Prop | Meaning |
| --- | --- |
| `params` | Path parameters of the list endpoint (`/companies/{companyId}/users`) |
| `urlState` | `false` keeps the view out of the URL |
| `urlPrefix` | Prefix for URL keys when a page has several tables |
| `deniedFallback` | Shown when the user may not see the table |
| `className` | On the wrapper |

## Common requests

- **"Add a column"**: add a `ColumnView` for a field of the model. A field that is not in the list response cannot be shown.
- **"Sort by X by default"**: `defaultSort: "x"` or `"-x"`, only for a field the API can sort by (`query.sort.fields`).
- **"Add a button per row"**: a row action with `kind: "custom"` and a handler on the provider ([wiring.md](wiring.md)).
- **"Show details when a row is opened"**: `row-expand`, with `options.columns` or a component registered in `rowDetails`.
- **"Show totals / group by status / a tree"**: add the feature. Set `aggregate` or `groupable` on the columns if the generator did not.
- **"A new kind of cell or toolbar button"**: a project cell or table feature, registered on the provider and listed under `registry` in `ftg.config.ts`.
- **"A 'New' button above the table"**: put it in `ui/<feature>-table.tsx` or the page; it is not a table feature.
