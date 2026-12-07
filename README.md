# ftg

Schema-driven forms and tables for React, generated from your OpenAPI file.

One package with these parts:

| Import | What it is |
| --- | --- |
| `ftg` (bin) | The CLI: `init`, `create`, `generate form`, `generate table`, `validate`, `preview`, `access`, `doctor`, `api diff`, `skill` |
| `ftg` | Core, safe in Server Components: `defineModel`, `defineForm`, transforms, validation, the UI contract type |
| `ftg/form` | The form engine (client): `<FtgProvider>`, `<FtgForm>`, and the permission store (`createPermissionStore`) |
| `ftg/table` | The table engine (client): `<FtgTable>`. Needs `@tanstack/react-table`, `@tanstack/react-query` and `nuqs` |
| `ftg/testing` | Test helpers and a native-element UI kit, used by the generated tests |
| `ftg/gallery` | `<FtgGallery>`: every input type on one page, live. A page for development, not for end users |
| `ftg/base-ui` | Adapters `ftg.ui.ts` uses when the project's shadcn/ui components are built on Base UI |

The documents it is built from are in [docs/](docs):

| Document | What it is |
| --- | --- |
| [openapi-backend-rules.md](docs/openapi-backend-rules.md) | The rules an OpenAPI spec must follow for generation to work well. For backend teams; the CLI's error messages point at its sections |
| [Front-Structure.md](docs/Front-Structure.md) | The feature-first folder structure generated code follows |
| [forms-tables-system.md](docs/forms-tables-system.md) | The design of the forms and tables system |
| [ftg-guard-integration.md](docs/ftg-guard-integration.md) | The design of permissions, with a table of what is built and what differs |

## Install

The package is not on npm yet. Install it from its git repository; it builds itself on install (`prepare` runs `tsup`), so no build step of your own is needed:

```bash
npm i github:sina-developer/FTG-CLI
```

The repository is private, so the machine (or CI) needs git access to it. To pin a version, add a tag or a commit: `github:sina-developer/FTG-CLI#v0.11.0`. With pnpm, allow the build script (`pnpm.onlyBuiltDependencies: ["ftg"]`), or it installs without `dist/`.

From a clone, the way the playground does it: `npm run build`, `npm pack`, then `npm i ../ftg/ftg-<version>.tgz`.

Peer dependencies are yours to add: `react-hook-form` for forms; `@tanstack/react-table`, `@tanstack/react-query` and `nuqs` for tables. `ftg init` and `ftg generate table` name what is missing.

## Quick start

```bash
ftg init        # once per project: shadcn/ui check, ftg.config.ts, wiring folder
ftg create      # guided: pick the spec, endpoints, then a feature and a layout per form
ftg validate    # the gate for anything a person, a generator or an AI wrote
ftg preview     # open a generated form in the browser with your components and theme
ftg preview --inputs   # every input type on one page, live, with your components
ftg skill       # teach your AI assistant how to work with ftg in this project
ftg doctor      # is everything installed, wired and up to date? Each problem with its fix
ftg api diff    # what changed in the API since the forms and tables were generated
```

`ftg create` only asks questions. It then runs the same code as the flag-based command and prints it, so CI, scripts and agents can repeat the run without a terminal:

```bash
ftg generate form --from openapi/core-api.yaml --operation createUser,updateUser --layout two-column
```

Then wire the app once:

```tsx
import { FtgProvider } from "ftg/form";
import { ui } from "@/ftg/ftg.ui";
import { dataSources, widgets } from "@/ftg/registry";
import { options } from "@/ftg/options.gen"; // written by ftg once a form or table needs choices from the API
import { CreateUserForm } from "@/features/create-user";

// `request` is yours: base URL, auth and headers stay in the project.
const core = { request: async ({ method, path, body }) => {
  // A form with files sends form data: pass it on as it is, and let the browser write its content type.
  const form = body instanceof FormData;
  const response = await fetch(`/api${path}`, { method, body: form ? body : body ? JSON.stringify(body) : undefined, headers: form ? undefined : { "content-type": "application/json" } });
  return { status: response.status, data: await response.json().catch(() => null) };
} };

<FtgProvider ui={ui} apis={{ core }} options={options} dataSources={dataSources} widgets={widgets}>
  <CreateUserForm onSuccess={(user) => router.push(`/users/${user.id}`)} />
</FtgProvider>
```

Edit forms take `params={{ id }}` and load their record through the paired `GET`, or take the record directly as `initial`.

Tailwind must see the engine's classes. `ftg init` adds this line to your global stylesheet when it finds one (the file shadcn recorded, or the usual `globals.css` / `index.css`); otherwise add it yourself, after the UI kit:

```css
@import "tailwindcss";
@import "ftg/styles.css";
```

## What gets generated

Domain code goes where the domain lives: each form in its own feature, each model in its entity. The `ftg` folder holds only domain-neutral wiring.

```
ftg.config.ts                         # folders, locales, named APIs, registered names
src/
  features/
    create-user/                      # one feature per form
      index.ts                        # public exports. Created once
      model/create-user.form.ts       # View and Behavior. Yours to edit
      api/create-user.api.gen.ts      # endpoint, request body, transforms. Never edit
      api/create-user.api.ts          # your overrides on the generated api. Created once
      ui/create-user-form.tsx         # thin <CreateUserForm>. Created once, yours
      ui/create-user-form.test.tsx    # generated test. Yours to extend
    update-user/
      …
  entities/
    user/
      index.ts                        # public exports. Created once
      model/user.model.gen.ts         # the User schema, one object, nothing else. Never edit
      model/user.model.ts             # your overrides on the generated schema. Created once
      model/user.source.json          # provenance: spec, operations, features, file hashes
  ftg/
    ftg.ui.ts                         # the UI kit injection: the only file that imports shadcn
    apis/core/conventions.ts          # how this backend reports validation errors
    registry/index.ts                 # your widgets and data sources, referenced by name
  messages/en.json                    # generated label keys; existing texts are never changed
```

- **Model and API are separate.** The model is a single object with the entity's fields as the API returns them (`{ format, entity, schema, fields }`): no endpoints, no request bodies. Everything about one endpoint (method, path, request body shape, how form values map to and from it, validation error statuses) is the feature's api definition. A form names both: `model: userModel, operation: createUserApi`.
- A feature imports its entity (`@/entities/user/model/user.model`, or a relative path when the project has no alias). Entities never import features.
- A project whose lint forbids relative imports sets `importStyle: "alias"` in `ftg.config.ts`: every import between generated files then uses the tsconfig alias (`@/features/create-user/model/create-user.form`), packages first and the project's own after a blank line. It needs a `paths` alias in tsconfig.json.
- A project whose lint lets a unit be imported only through its `index.ts` sets `entityImports: "entry"` in `ftg.config.ts`: forms and tables then import the model from the entity's public entry (`@/entities/user`), which exports it.
- The feature name defaults to the operation name in kebab-case (`createUser` → `create-user`). `ftg create` asks and suggests it; `--feature createUser=register-user` sets it for scripts. The choice is remembered in `user.source.json`.
- One feature holds one form. Putting a second operation into the same feature is refused with the fix.
- The folders are templates in `ftg.config.ts` (`paths.feature`, `paths.entity`), set by `ftg init --features <dir> --entities <dir>`.
- `ftg validate` finds schemas by scanning those folders and ignores hand-written files beside them.

| Endpoint | Becomes |
| --- | --- |
| `POST` | Create form |
| `PUT` / `PATCH` | Edit form, prefilled from the matching `GET /{id}` |
| `GET` list | Table |
| `DELETE` | Row action on the table, with a confirmation |

## Forms with lines

A field that is a list of objects (invoice lines, order items) is drawn as a grid: one row per line, one column per field of a line.

```bash
ftg generate form --from openapi/sales-api.yaml --operation createInvoice
```

Each column gets the widget it would get in a form (text, number, money, switch, select with a data source…), and the form file lists them, so they are yours to edit:

```ts
{
  name: "lines",
  widget: "line-items",
  label: { key: "invoice.field.lines", default: "Lines" },
  span: 2,
  columns: [
    { name: "description", widget: "text", label: … },
    { name: "quantity", widget: "number", label: … },
    { name: "unitPrice", widget: "money", label: … },
    // Worked out, not typed. Not a field of the API here, so it is only shown.
    { name: "lineTotal", widget: "number", label: …, compute: { kind: "product", of: ["quantity", "unitPrice"] }, aggregate: "sum" },
  ],
}
```

- **Add and remove.** "Add line" below the grid, a remove button on each line. `minItems` and `maxItems` from the spec switch the buttons off at the limits and are validated.
- **Computed columns.** `compute` is the product or the sum of other columns of the same line. When the column is also a field of the API it is sent with the line; otherwise it is only shown. The generator adds a line total when a line has a quantity and a unit price.
- **Totals.** A column with `aggregate` (`"sum"`, `"avg"`, `"min"`, `"max"`, `"count"`) gets a total under the lines.
- **Same rules as the rest of the form.** Each line goes through the endpoint's transforms (amounts are typed in major units and sent in the API's units) and is validated by the Model. An error shows on its own cell, including server errors that name a line (`lines.2.quantity`).
- **Permissions** apply to the field as a whole: a user who may not change `lines` sees the grid read-only.

### Lines, further

- **Rules per line.** A column can be shown, disabled or required depending on the other fields of the same line: `{ name: "reason", …, visibleWhen: { field: "kind", op: "eq", value: "other" }, requiredWhen: … }`. A cell that is not shown is neither checked nor sent, even when the API's schema marks the field required.
- **Order.** `options: { reorder: true }` on a `line-items` or `repeater` field adds arrows that move a line up and down; in a grid a line can also be dragged. The order on screen is the order sent.
- **A list inside a line.** A list of objects whose items hold a list of objects themselves (the legs of a trip, each with stops) is generated as cards (`repeater`), with the inner list as a small grid inside each card. It is described the same way, one level down: the column of the inner list has `columns` of its own.

## Tables

```bash
ftg generate table --from openapi/shop-api.yaml --operation listProducts --features search+filters+view+pagination
```

A table is its own feature, next to the forms, and shares the entity's model:

```
src/features/list-products/
  index.ts
  api/list-products.api.gen.ts      # the list endpoint: paging, sorting, filters, where the rows are. Never edit
  api/list-products.api.ts          # your overrides. Created once
  ui/list-products-table.test.tsx   # generated test. Yours to extend
  model/list-products.table.ts      # columns, filters, row actions and features. Yours to edit
  ui/list-products-table.tsx        # thin <ListProductsTable>. Created once, yours
```

**Read from the spec, never guessed.** How the endpoint pages (page/size, offset/limit, or everything at once), which fields it can sort by and the exact value for each direction, its filter and search parameters, where the rows and the total are, and whether there is a `DELETE`. A table never offers a sort or a filter the API does not have; what had to be assumed (for example whether pages start at 0 or 1) is reported with the fix.

**Features are chosen per table.** In `ftg create` you tick them; in scripts you pass `--features`. What the endpoint cannot do is shown with the reason and cannot be picked.

| Where | Features |
| --- | --- |
| Toolbar | `search`, `column-search` (a search box with a column picker), `filters`, `view` (show/hide columns, compact rows, reset), `refresh`, `export` (CSV), `create` (a "New" button) |
| Columns | `column-resize`, `column-reorder`, `column-pin` |
| Rows | `row-selection`, `bulk-actions`, `virtual-scroll`, `grouping`, `tree`, `pivot`, `row-expand`, `row-edit`, `batch-edit` |
| Footer | `pagination`, `row-count`, `totals` |

**A filter by another record is a dropdown of names.** A query parameter named `<name>Id` beside a reference `<name>` on the rows (`categoryId` with `category`, or `tagId` with a list `tags`) becomes a select that loads its choices from the data source `<name>.options`, the same one the form's field uses. Nobody types an ID.

**The New button.** When the list's path also has a `POST`, the table gets the `create` feature: a button that goes to `options.to` (`/posts/new` by default; change it to your route) through the provider's `navigate`. A user without permission for that endpoint does not see it.

Filters and searches are on the toolbar; nothing is put inside header cells. A table either pages or scrolls: `pagination` and `virtual-scroll` cannot be on together.

**Totals, groups, levels and details.** Four more features, all off until you pick them:

| Feature | What it does | Needs |
| --- | --- | --- |
| `totals` | A row at the bottom with each column's total | A column with `aggregate` (`"sum"`, `"avg"`, `"min"`, `"max"`, `"count"`) |
| `grouping` | A "Group by" menu; groups open and close and carry their own count and totals | An endpoint that returns the whole list, and a column with `groupable: true` |
| `tree` | Rows nested under their parents, with arrows | Rows that hold a list of children, or name their parent |
| `row-expand` | A plus sign that opens a panel under the row | Nothing |

```bash
ftg generate table --from openapi/ledger-api.yaml --operation listAccounts --features tree+totals+row-expand+view
```

The generator fills in the details: amounts and quantities get `aggregate: "sum"`; choices, yes/no fields and references get `groupable: true`; and the tree's source is read from the row schema.

```ts
columns: [
  { name: "type", cell: "badge", header: …, groupable: true },
  { name: "balance", cell: "money", header: …, aggregate: "sum" },
],
features: [
  { name: "grouping", options: { by: "type", collapsed: true } },   // start grouped, groups closed. Both optional
  { name: "tree", options: { children: "children", expand: 1 } },   // or { parent: "parentId" }; expand: levels open at the start, true for all
  { name: "row-expand", options: { columns: ["notes"], slot: "account.history", height: 160 } },   // all optional
  { name: "totals", options: { of: "roots" } },                     // in a tree: "roots" (default), "leaves" or "all"
],
```

What to know about each:

- **Totals are honest about what they cover.** With the whole list in the browser the row says "Total" and covers every matching row, whatever the page. On a paged endpoint it says "Total of this page", and under virtual scrolling "Total of loaded rows" until everything has arrived. Amounts in different currencies are never added together: each currency gets its own total.
- **Grouping needs the whole list.** Groups made from one page would look complete and be wrong, so on a paged endpoint the feature cannot be picked. While a table is grouped every group is on screen and pages are not used. A list of more than 500 rows starts with its groups closed, unless the table sets `collapsed` itself. The group column is kept in the URL.
- **A tree is read from the data.** `children` names a list of rows inside each row; `parent` names a field holding the parent's ID, which needs an endpoint that returns the whole list. Searching keeps the parents of a match, sorting orders each level among itself, pages count top-level rows, and selecting a parent selects everything under it. A table is either a tree or grouped, not both.
- **Totals in a tree** add up top-level rows by default, because a parent usually already holds the sum of its children (a chart of accounts does). Use `of: "all"` when each row holds only its own amount.
- **Row details** show, by default, the columns that are hidden right now, with values in full. List `columns` to fix what is shown, or name a `slot` to draw your own component:

```tsx
<FtgProvider rowDetails={{ "account.history": ({ row }) => <AccountHistory id={String(row.id)} /> }} …>
```

All four work with `virtual-scroll`. A details panel then has a fixed height (`height`, 160 by default) and scrolls inside itself, so the table always knows where every row sits.

**Editing a row in place.** With `row-edit`, a pencil on each row turns its cells into inputs:

```bash
ftg generate table --from openapi/core-api.yaml --operation listUsers --features filters+pagination+row-edit
```

- The inputs are the form's widgets, and the row is checked by the Model before anything is sent.
- The whole row is saved through the entity's `PUT` endpoint (`PATCH` when there is no `PUT`): fields without a column are sent as the row has them, a reference is sent as its ID, and a `version` goes back as it was read.
- Enter or the check mark saves, Escape or the cross cancels. One row is edited at a time.
- A validation error from the server lands on its cell. A conflict (409) is said above the table and what was typed stays.
- Permissions are honoured: a field the user may not change stays as text and is not sent, a row with `capabilities.update: false` has no pencil, and without the endpoint's permission nothing can be edited.

The feature is offered only when the API can save one row. The generator describes that endpoint in the table's api file and writes an `edit` block (the endpoint and one input per field) into the table file.

**A pivot.** With `pivot`, a button swaps the rows for a summary of them:

```bash
ftg generate table --from openapi/ledger-api.yaml --operation listDepartments --features grouping+pivot+pagination
```

- One column goes down the side, another across the top, and each cell holds a total or a count of rows. Every row and every column has its own total.
- The user picks all three from the toolbar. Columns marked `groupable` can go down the side or across the top; columns with an `aggregate` can fill the cells, and "Count of rows" is always there.
- The choice is kept in the URL, so a pivot can be shared. Search and filters still narrow what is summarized.
- Like grouping, it needs an endpoint that returns the whole list, and it needs two `groupable` columns. It cannot be combined with `tree`.
- `options: { on: true, rows: "kind", columns: "active", value: "headcount" }` opens the table as a pivot and sets what the button starts with. `value: "#count"` counts rows.

**Editing many rows at once.** With `batch-edit`, an "Edit rows" button turns every row into inputs:

```bash
ftg generate table --from openapi/sales-api.yaml --operation listCustomers --features pagination+batch-edit
```

- Changed cells are marked and counted. Typing the old value back is no longer a change, and a row's changes can be undone on their own.
- Changes are kept while the user pages, sorts and filters.
- "Save changes" first checks every changed row against the Model; while any of them is not valid, nothing is sent. Then it lists old and new values for a last look.
- The rows are saved one after another through the entity's `PUT` (or `PATCH`) endpoint. A row that fails keeps what was typed, with the reason on its cell or on the row, and the others are saved. When everything was saved the table goes back to reading.
- It uses the same `edit` block as `row-edit`, follows the same permissions, and the two cannot be on together.

**The user's own layout.** Column widths, order, hidden and pinned columns and row density are remembered per table in the browser, and "Reset layout" brings back the default. A layout saved before the table changed is fitted to the new columns.

**10,000+ rows.** With `virtual-scroll` only the rows in view are drawn. A table without it does the same by itself whenever it has more than 200 lines to draw at once (a big group opened, a whole tree expanded, a long list without pages): the table becomes a box that scrolls, and goes back to its natural height when there is less to show. An endpoint that returns everything is sorted and searched in the browser; a paged endpoint is loaded page after page as the user scrolls.

**In the URL.** Page, sort, search, filters, grouping, the pivot, and which groups, parent rows and row details are open are kept in the URL, so a view can be shared and the back button works. Pass `urlState={false}` for a table in a dialog.

**Groups inside groups.** Rows can be grouped by more than one column: the toolbar has "Group by" and "Then by", and a column's menu offers "Then group by this column" for deeper levels. Each level has its own heading with its count and totals; closing a group hides the groups inside it. A table can start that way with `options: { by: ["region", "channel"] }` on `grouping`.

**A pivot by several columns.** Either side of a pivot can name two columns ("Then down the side", "Then across the top"): every combination of their values that has rows is a line or a column of its own (`North / Web`).

**Rows loaded when their parent is opened.** When the API has an endpoint for the rows under a row (`GET /accounts/{id}/children`), a table with `tree` loads them through it the first time a parent is opened: `options: { load: "/accounts/{id}/children", hasChildren: "hasChildren" }`. `hasChildren` names the field that says whether a row has any (a boolean or a count); without it every row can be opened. The generator writes both when it finds the endpoint.

**Totals from the API.** When a list's answer carries totals for the whole list (an object named `totals`, `sums` or `aggregates` beside the rows, by field name), the totals row shows those, and a paged table then shows a real total, not the sum of one page. Set `response.totalsPath` in the table's api file for another name.

**Cells:** `text`, `number`, `money`, `date`, `datetime`, `badge` (enums), `boolean`, `email`, `link`, `list`. A list of references (`tags: [{ id, name }]`) or of plain values gets a `list` column: the names side by side, the first three and a count of the rest, all of them in the tooltip and in the CSV export. Text is always escaped, and links only follow `http`, `https`, `mailto` and `tel`.

**Row actions:** Edit (when the API has `PUT`/`PATCH`; it navigates to `/products/{id}/edit`, change `to` to your route) and Delete (when the API has `DELETE`; asks first, also for several selected rows).

**Your own row actions.** Add an action with `kind: "custom"` to the table file and register a function under its `id`:

```ts
rowActions: [
  { id: "approve", label: { key: "invoice.action.approve", default: "Approve" }, kind: "custom", bulk: true,
    confirm: { title: { key: "invoice.action.approve.confirm", default: "Approve this invoice?" } } },
],
```

```tsx
<FtgProvider actions={{ approve: async (rows) => { await api.approve(rows.map((row) => row.id)); } }} …>
```

The function gets the rows the action applies to: one row from the row's menu, or every selected row when `bulk: true` puts it on the bulk bar. `confirm` asks first. When the function is done the list is loaded again; if it throws, the table says the action failed. List the id under `registry.actions` in `ftg.config.ts` so `ftg validate` knows it has a handler, and limit it like any action: `ftg access set invoice --action approve --require invoice.approve`.

Wire it once, beside the form provider:

```tsx
<QueryClientProvider client={queryClient}>
  <NuqsAdapter>
    <FtgProvider ui={ui} apis={{ core }} navigate={router.push}>
      <ListProductsTable />
    </FtgProvider>
  </NuqsAdapter>
</QueryClientProvider>
```

To add a toolbar item, footer or behavior of your own, see [docs/adding-a-table-feature.md](docs/adding-a-table-feature.md).

## Choices from the API

A field or a filter that points at another record needs that record's names to choose from. ftg calls the thing that loads them a data source, and names it by one rule: **the field's name without its `Id` or `Ids`, then `.options`**. `categoryId` loads `category.options`; so does a `categoryId` filter on a table; `tagIds` loads `tag.options`.

**ftg writes the loader when the spec has the list.** For `category.options` it looks for a `GET` on a collection named after the record (`/categories`, no path parameters) whose rows have an `id` and a `name` (or `title`, `label`, `code`). When there is one, generating a form or a table also writes:

- `entities/category/api/category.options.gen.ts`: which request to make, where the rows are in the answer, and which keys are the value and the label. Plain data, read from the spec.
- `src/ftg/options.gen.ts`: the list of all of them.

Pass that list to the provider once, and every such dropdown works with no code of yours:

```tsx
import { options } from "@/ftg/options.gen";

<FtgProvider ui={ui} apis={{ core }} options={options}>
```

- The request goes through your own API client (`apis`), so auth and headers are yours as always. Fields that ask at the same moment share one request.
- A paged list endpoint that can be searched gives its field a search box (`lookup`), which asks for what is typed. One that cannot be searched is asked for its largest page (200 at most), and the command says so (`OPTIONS_FIRST_PAGE`).
- A field not named after its records says where they come from with `x-options-from: <operationId>` in the spec.
- **Yours wins.** A data source of the same name in `dataSources` replaces the generated one.
- **What is left is named once.** For a field with no list endpoint in the spec, the command prints the names with the lines to paste (`DATA_SOURCES_TO_REGISTER`); `ftg validate` warns about exactly those and no others.

Forms generated before 0.11.0 keep the names they have (`roles.options` for a list of IDs); only newly generated ones follow the one rule.

## Editing rows, further

- **Arrow keys move between the cells being edited.** Up and down go to the same column of the next row. Left and right move on once the caret is at the edge of the text. Alt with an arrow always moves, also out of a dropdown or a date.
- **A conflict asks whose version stays.** When the API answers `409` or `412` to a row save, the table says so and offers "Load the latest" (what was typed is dropped) and, when the endpoint has a paired `GET`, "Save mine anyway": the row is read again and what was typed is saved on top of it, against the version it has now.
- **One request for a batch.** When the spec has a `PATCH` or `PUT` on the list's own path whose body is a list of rows (bare, or under one key), "Edit rows" saves all changed rows through it in one request: each row with its ID, what changed and what must always be sent. The API takes all or none; errors it reports per row (`items[2].price`) land on that row's cell. Without such an endpoint rows are saved one by one, as before.
- **Leaving with unsaved changes** makes the browser ask first, for a row being edited and for rows changed in a batch. A form does the same with `warnOnLeave` (`<UpdateUserForm warnOnLeave />`).

## What a form sends

| Endpoint | Sent |
| --- | --- |
| `POST` (create) | Every field of the form |
| `PUT` (replace) | Every field of the form, every time |
| `PATCH` (change) | Only the fields the user changed, plus what the endpoint always needs |

With a `PATCH` endpoint, a field that is not in the request means "leave it as it is". Nothing the user did not touch can be overwritten, which matters most when some fields are limited by permissions.

- **Changed** means different from the record the form was filled with. Typing the old value back is not a change; a field the user emptied is sent as empty (`null` where the API allows it).
- **Always sent:** fields that exist only to go back, such as the `version` a record was read with. The generator lists them under `alwaysSend` in the api file.
- **Nothing changed:** no request is made, and the form says so.
- **Rows edited in a table** follow the same rule, and are saved through the `PATCH` endpoint when the API has one.
- **Validation** covers what is sent.

The generator reads this from the spec (`partial: true` on the endpoint). It can be set by hand in the api file, for a `PUT` that accepts part of a record or a `PATCH` that wants everything:

```ts
export const updateCustomerApi = extendOperation(updateCustomerApiGen, { partial: true, alwaysSend: ["version"] });
```

## Permissions

Limit who sees and changes an entity's form fields, table cells, endpoints and actions. Two halves, kept apart:

| Half | Where it lives | Changes |
| --- | --- | --- |
| **What needs which permission** | One access file per entity, written by `ftg access` | When the rules change (a commit) |
| **Which permissions this user has** | Your app, at runtime, through an adapter | Per user, per sign-in, on the fly |

So user A and user B get different screens from the same files: the access file names keys (`product.price.view`), and your backend says which keys the signed-in user holds.

### Limit something

```bash
npx ftg access set                 # in a terminal: asks what to limit, shows the result, writes once
npx ftg access list                # what is limited, what can be named, every key in use
```

The same without questions (CI, scripts, agents):

```bash
# the whole entity, an endpoint, fields, a row action that each row must allow too
npx ftg access set product --view product.view
npx ftg access set product --operation createProduct --require product.create
npx ftg access set product --field price,cost --view "product.{field}.view" --edit "product.{field}.edit|admin.all"
npx ftg access set product --action delete --require product.delete --record-action delete
npx ftg access remove product --field cost      # or --view, --operation, --action, --all
```

A requirement is one key, all of several (`a+b`) or any of several (`a|b`). `{entity}`, `{field}`, `{operation}` and `{action}` are filled in, so one flag covers several names. `--dry-run` and `--json` work as everywhere.

It writes `src/entities/product/model/product.access.ts` (plain data, yours to edit) and the index `src/ftg/access.gen.ts`. Forms and tables are not touched: they look their entity up by name.

```ts
export const productAccess = defineAccess({
  format: 1,
  entity: "product",
  view: { key: "product.view" },
  operations: { createProduct: { key: "product.create" } },
  fields: { price: { view: { key: "product.price.view" }, edit: { any: [{ key: "product.price.edit" }, { key: "admin.all" }] } } },
  actions: { delete: { use: { key: "product.delete" }, recordAction: "delete" } },
});
```

### Wire it once

```tsx
import { createPermissionStore, FtgProvider } from "ftg/form";
import { access } from "@/ftg/access.gen";

// One store for the app. It starts as "loading": nothing protected is shown yet.
export const permissions = createPermissionStore();

// After sign-in (and again whenever the user, tenant or role changes):
const keys: string[] = await fetch("/api/me/permissions").then((response) => response.json());
permissions.set(keys, user.id); // every form and table on screen follows. The second argument says who the keys are for
// permissions.reset()          on sign-out
// permissions.setStatus("error") when the list could not be loaded

<FtgProvider ui={ui} apis={apis} access={access} permissions={permissions}>
```

Already have a permission system (a hook, a store, a library)? Skip the store and pass your own adapter; it is two hooks:

```ts
const permissions: PermissionAdapter = {
  useStatus: () => (useSession().ready ? "ready" : "loading"),
  useCheck: () => useSession().can,      // (key: string) => boolean
};
```

### Another user, another company

Say who the keys are for, as the second argument of `permissions.set` (a user ID, with the company or tenant when the app has those), or with `permissions.setScope(…)` when that is known before the keys are. When it changes:

- every table asks its list again, and what was fetched for the previous user is cancelled and thrown out of the query cache, not kept for later;
- what was selected, opened or being edited in a table is gone, and a form starts over: its record is read again and what was typed is dropped.

So nobody sees rows that were loaded for someone else, also not for a moment. An app that never says who is looking behaves as before. With an adapter of your own, add `useScope` to it.

### Sections of a form, parts of a table

```bash
ftg access set user --section pay --view user.pay.view          # a section of every form of the entity
ftg access set user --section updateUser:pay --view user.pay.edit   # of one form only
ftg access set user --slot history --view user.history.view     # the row details a table calls "history"
```

A section the user may not see is not drawn, in a grid, tabs or a wizard, and its fields are neither checked nor sent. A slot is a part the app supplies to a table under a name (`row-expand` with `options.slot`).

### Strict mode, and the inventory

```bash
ftg access inventory            # every place a permission can apply, with what it needs today
```

The inventory lists each entity's forms, tables, sections, fields, row actions, table tools and slots as `limited` (its own rule), `inherited` (no rule, but the entity has one), `public` or `open`, and names the forms, tables and actions nobody has said anything about. It is the list a team goes through when it decides who may do what; `--json` gives it to a script.

With `access: { strict: true }` in `ftg.config.ts`, that last group fails `ftg validate` (`ACCESS_UNDECLARED`): every form, table and action must have a rule, be covered by the entity's own, or be declared open on purpose:

```bash
ftg access set user --public listUsers,export      # open to everyone who can see the entity
ftg access set user --public "*"                    # everything of this entity
```

Without strict mode nothing changes: what has no rule is open.

### What the user sees

| Rule | Form | Table |
| --- | --- | --- |
| Entity `view`, or the endpoint's key, missing | Not drawn (`deniedFallback` if you pass one) | Not drawn, and no request is made |
| Field `view` missing | Hidden, not validated, not sent | Column and its filter removed |
| Field `edit` missing (`create` on create forms) | Read-only, not sent | — |
| `recordScoped` field, row says no | Hidden / read-only | The cell shows "—", in exports too |
| Action key missing | — | Row action, bulk action or tool removed |
| `recordAction`, row says no | — | Removed for that row; bulk actions skip it |
| Record has `capabilities.update: false` | Everything read-only, no submit button | — |

Per-row decisions come from the API on each record: `{ …, capabilities: { update: true, delete: false, fields: { price: { view: true, update: false } } } }` (`capabilitiesPath` moves it). A row that does not answer is denied.

Rules can only narrow, and when in doubt the answer is no: rules without an adapter, permissions still loading, or a failed load all show nothing protected.

**This shapes the screen; it is not security.** The server must enforce the same rules and leave restricted values out of its responses.

**Limited fields and saving.** A field the user may not change is never sent. With a `PATCH` endpoint that is all there is to it: absent means unchanged. With a `PUT` endpoint the record goes out without that field, so the stored value survives only if the API keeps it. `ftg validate` warns about such an endpoint (`ACCESS_FULL_UPDATE`) until you either use the PATCH endpoint or confirm the API's behaviour in the api file with `ignoresUnauthorizedFields: true`. On a create form, `ftg validate` also warns when a limited field is required.

`ftg validate` also fails on a rule that matches no field or endpoint (after an API rename the field it protected would be open), a malformed requirement, an access file the app does not load (`ftg access sync` repairs the index), and, when `registry.permissionKeys` in `ftg.config.ts` lists your backend's keys, any key outside that list.

## Templates

When several screens are arranged the same way (every list page has the same tools and row actions, every settings form starts with a name), the arrangement can be written once. A **template** holds what the screens share; each screen keeps what is its own (its fields, labels, endpoint) and says which of its fields play the parts the template asks for.

```bash
npx ftg template extract list-posts list-customers --name crud-list
```

compares the two tables and writes `src/ftg/templates/crud-list.template.ts`: the tools, row actions and page size they share, the columns they share as **parameters** (`title`, `status`), and what differs only by a value (the route of the Edit action) as a parameter too. No screen is changed yet; the command prints how to put the template on each:

```bash
npx ftg template apply crud-list --feature list-posts,list-customers
```

A table on a template looks like this. It is an ordinary table to everything else (the engine, `ftg validate`, permissions, tests):

```ts
export const listPostsTable = fromTemplate(crudListTemplate, {
  version: 1,
  id: "post.list",
  model: postModel,
  query: listPostsApi,
  params: { title: "title", status: "status", editTo: "/posts/{id}/edit" },
  columns: [ /* its own columns, with headers and choices */ ],
  filters: [ /* … */ ],
  empty: { title: { key: "post.list.empty", default: "No posts found" } },
  overrides: { pageSize: 50 },            // what this one table does differently
});
```

- **Change every screen:** edit the template file.
- **Change one screen:** `overrides` in its file.
- **A change that could break a screen** (a new required parameter, another layout): add it as the next version in the template file. Screens stay on their version until `ftg template upgrade crud-list` moves them, showing what changes on each one first (`--dry-run` only shows).
- **Leave:** `ftg template detach --feature list-posts` turns the file back into a table of its own that draws the same.
- `ftg template list` shows every template, who is on which version, and which screens are on none.

A table takes from a template only what its own API can do: a Delete action where there is a `DELETE` endpoint, grouping where the list can be grouped. A parameter can be optional, and what needs it is left out where it is not given. So one template serves entities that differ.

Writing a template by hand, parameters, places, versions, every error and its fix: [docs/templates.md](docs/templates.md).

## Checking a project

```bash
ftg doctor
```

Looks the project over the way you would after "it does not work", and writes nothing. Each line is fine, something to look at, or something to fix, with the fix:

- the config loads; `ftg` and the packages the engines need are installed;
- `ftg.ui.ts` is there, has the table parts if there are tables, and shadcn/ui has every component (Radix or Base UI);
- the global stylesheet lets Tailwind see the engines' classes;
- the spec each entity was generated from is still there and has not changed since;
- the generated choices (`options.gen.ts`) and access rules (`access.gen.ts`) are imported by the app;
- tests can run, the live preview can run, the AI skill matches this version;
- and what `ftg validate` says.

Exit code 1 when something does not work; `--json` for CI.

```bash
ftg api diff [entity] [--from <spec>] [--exit-code]
```

Compares the spec as it is now with the contracts on disk (`*.api.gen.ts`, `*.model.gen.ts`), endpoint by endpoint, and writes nothing. It says what generating again would change, and marks what is broken until then: a field the form sends that is gone, a field that became required, a limit that got tighter, a choice that was removed, a filter or sort the table still uses, an endpoint that moved or left the spec. New optional fields, new choices and new filters are listed without the mark. `--from` compares with another file (the next version of the API, before it is merged); `--exit-code` makes any difference a failed check.

## Entities in a shared package (monorepos)

A monorepo that keeps its domain in a package of its own can have ftg write entities there and features in the app:

```ts
// apps/web/ftg.config.ts
paths: { feature: "src/features/{feature}", entity: "../../packages/domain/src/entities/{entity}" },
imports: { "../../packages/domain/src": "@acme/domain" },
```

`imports` says how a folder outside the app is imported. Forms and tables then import their model as `@acme/domain/entities/user/model/user.model`, generated choices and access rules land in the package too, and files inside the package keep importing each other the short way. The package must let those paths be imported (its `exports`, or the workspace's tsconfig paths). `ftg validate`, `ftg doctor` and `ftg api diff` follow the same mapping.

## AI assistants

ftg ships a skill: a short set of instructions that tells an AI coding assistant how to work with ftg in your project. With it, "add an edit form for invoices" or "let only managers see the salary column" becomes the right `ftg` command, an edit to the right file and a `ftg validate`, instead of a hand-written form.

```bash
ftg skill              # install or update it in .claude/skills/ftg/
ftg skill --agents     # also add a pointer to it in AGENTS.md, for assistants that read that file
```

`ftg init` installs it for new projects (`--no-skill` to skip). Commit the files, so everyone's assistant has them, and run `ftg skill` again after upgrading ftg.

What it teaches:

- Generate with the CLI and edit the result; never write a form or table by hand, never edit a `*.gen.ts`.
- Use flags and `--json` (an assistant has no terminal to answer questions in), and what the exit codes mean.
- Run `ftg validate --json` after every change and follow each problem's `fix`.
- Where files go, how the provider is wired, and how to register data sources, row actions and custom widgets.
- How forms, tables and permissions are changed, in three reference files it reads only when the task needs them.

The files are plain Markdown and yours to extend with your team's own rules. A file you edited is never overwritten without `--on-conflict`.

## Generated tests

Each form gets a test file beside its component, `features/<feature>/ui/<feature>-form.test.tsx`, written for the runner the project already has (Vitest or Jest, found in the project or a parent `package.json`). With Testing Library and MSW it checks:

1. every field renders;
2. required fields show an error and nothing is sent (on an edit form: after a required field is emptied);
3. the request body equals the expected write shape and passes the model's validation;
4. a server validation error lands on its field.

Edit forms also check that the record is loaded through the paired `GET` and shown.

Each table gets one too, `features/<feature>/ui/<feature>-table.test.tsx`. Its columns are read from the table file when the test runs, so hiding, adding or renaming a column there does not fail it (a test about one column, such as sorting by it, is skipped once that column is hidden). It checks that the columns and the API's rows show, and then only what that table and its endpoint have: that the next page, a sort, a filter and a search are asked of the API with the parameters the spec names, and that a row is deleted only after it is confirmed.

- The values are worked out at generation time and written into the file as plain literals, so the test reads as expectations and fails when the form or its api definition drifts.
- Tests draw with `testUi` from `ftg/testing` (native elements) and a flat layout, so they check the form's data contract and do not depend on your UI kit or on the form being a wizard or tabs.
- When no valid value can be worked out for a field (a required field with an unusual `pattern`, an array or object), the affected tests are written as `it.todo` with the reason, and the command warns. Nothing is guessed.
- Without a runner no test is written and the command says what to install. `--no-tests` skips them.
- A project with Vitest but no Vitest or Vite config gets a minimal `vitest.config.mts`, once: the `jsdom` environment, JSX compiled whatever tsconfig says (Next.js sets `"jsx": "preserve"`), and the import aliases of tsconfig (`@/…`). It is yours from then on.
- A test file is yours to extend: like a form file, it is replaced silently only while untouched.

Needed in the project: `vitest jsdom @testing-library/react @testing-library/user-event msw` (for Jest: `jest jest-fixed-jsdom` instead of `vitest jsdom`). The Jest output is generated but has not been run against a real Jest setup yet.

`ftg/testing` also exports the helpers the tests use (`fillForm`, `submitForm`, `invalidFields`, `fieldError`, `createTestApi`, `validationErrorBody`) for tests you write by hand.

## Live preview

```bash
ftg preview create-user
```

Opens the form in your browser, drawn with your own components and your stylesheet, against a stand-in backend. It is one page served from inside your project by the project's own Vite; nothing is written into the project and nothing is sent anywhere.

- **Forms and tables:** `ftg preview list-products` opens a table the same way, served from generated sample rows (25, 250 or 10,000) by a stand-in backend that pages, sorts and filters as the table's api file says. Each request the table makes is shown under it.
- **Live:** saving the form or table file updates the page.
- **What you can try:** dark mode, RTL, a server that rejects the submit (to see where errors land), and a panel showing the exact request body each submit would send. Edit forms start with a sample record; dropdowns get sample options.
- **In `ftg create`:** the layout step of a form and the features step of a table always show the terminal sketch and, where it can run, offer "Open live preview". The page then follows each choice you try, before the form or table is written.
- **Works without a Vite config:** in a Next.js project it uses your tsconfig aliases. It needs `vite` installed, which is already there if the project uses Vitest.
- **Tailwind without a Vite config:** when the project's PostCSS config runs Tailwind, the preview uses that. When it does not (a project that builds Tailwind through its bundler alone), the preview loads Tailwind's own plugin from the project by itself: `@tailwindcss/vite` if installed, else `@tailwindcss/postcss`. With neither, the page still opens, unstyled, and the command says what to install (`PREVIEW_UNSTYLED`; `npm i -D @tailwindcss/postcss`, which changes nothing about how your app is built).
- **No desktop browser** (SSH, CI, no display): the server starts and prints the URL without opening anything; the wizard falls back to the sketch. `--no-open` does the same on request, `--port` picks the port, `--json` prints the URL as one JSON document.
- The stylesheet is the one shadcn recorded in `components.json`, or the usual `globals.css` / `index.css`. If none is found the page says so and uses plain Tailwind.

The stand-in backend is a small in-page client, not MSW, so no service worker file is added to your `public/` folder.

### Every input type on one page

```bash
ftg preview --inputs
```

Opens a gallery of all the input types, in the way a component workshop shows components: each one drawn with your components and your theme, with one or more examples you can type into. It needs nothing generated, so it works right after `ftg init`.

- **Per input:** what it is for, when the generator picks it, and the examples (a mask that is sent with or without its pattern, a percentage kept as a fraction, a list of IDs).
- **Sends:** beside each example, the request body it would send right now. It follows your typing and goes through the same steps a generated form uses, so `1299` typed into a price kept in cents shows `129900`. When the value is not valid yet, it says why.
- **Code:** the lines to write in a form file for that example, with a copy button, and the field as the model has it.
- **Switches:** start empty or with sample values, disable everything, show an error under every input, open all the code. The page bar adds dark mode, RTL and the Persian texts of the engine.
- **Search** by name, by what an input is for, or by group ("several choices").

The same page is a component, so it can live in your app while you develop (a route behind a flag, a page of your own Storybook):

```tsx
import { FtgGallery } from "ftg/gallery";

// Inside your <FtgProvider>, so it uses your UI kit and your widgets.
<FtgGallery />
```

Rendered inside your own provider it also shows the widgets your project registered, first on the page. Give each an example through `stories`, or it is shown on a plain text field:

```tsx
<FtgGallery
  stories={[
    {
      id: "national-id",
      widget: "national-id",
      note: "Digits only.",
      fields: [{ name: "nationalId", label: "National ID", field: { type: "string", required: true, maxLength: 10 }, sample: "0012345678" }],
    },
  ]}
/>
```

`ftg preview --inputs` shows the package's inputs only: the CLI knows the names of your widgets, not where their components are.

## Running it again

- `*.gen.ts` is always rewritten.
- A form file is rewritten silently only if it is exactly what ftg last wrote (its hash is in `*.source.json`).
- If you edited it, ftg asks: keep yours, replace, show the diff, or write the new version beside it as `.new`. Without a terminal, pass `--on-conflict keep|replace|new`; with no flag the command stops with exit code 2 and changes nothing.
- All files are written at the end, after every question is answered. `--dry-run` shows the plan and writes nothing.
- Two commands at once are safe: while one writes, `ftg validate` waits for it instead of reading a project that is half new (a contract that already names a field its form does not have yet). If the writer takes longer than ten seconds, validate says so (`WRITE_IN_PROGRESS`).

## Rules the CLI follows

- `--json` on every command prints one JSON document and never asks.
- Exit codes: `0` ok, `1` validation failed, `2` config or usage error.
- No prompt without a terminal: the command fails with exit code 2 and names the missing flag.
- Every error says how to fix it.
- Schemas are plain data. Functions (data sources, custom transforms, widgets) are registered by name; `ftg validate` rejects a function inside a schema.

## Next.js

Forms and tables are Client Components (`ftg/form` and `ftg/table` start with `"use client"`), and so are the generated components that wrap them. Render them from a page and pass what the route knows as props. The provider goes in a client file of its own (`app/providers.tsx`) that the root layout renders.

**An edit page.** The form needs the record's ID from the route. Read `params` in the page, a Server Component, and hand the ID down:

```tsx
// app/posts/[id]/edit/page.tsx
import { UpdatePostForm } from "@/features/update-post";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <UpdatePostForm params={{ id }} />;
}
```

**With `cacheComponents: true`** (what new Next.js 16 apps have in `next.config`), reading `params` is uncached data and must happen under `<Suspense>`, or the build stops with "uncached data was accessed outside of `<Suspense>`". Keep the page itself static and await inside the boundary:

```tsx
// app/posts/[id]/edit/page.tsx
import { Suspense } from "react";
import { UpdatePostForm } from "@/features/update-post";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <EditPost params={params} />
    </Suspense>
  );
}

async function EditPost({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <UpdatePostForm params={{ id }} />;
}
```

A Client Component page that calls `use(params)` needs the same boundary above it. The same goes for a table: it keeps its page, sort and filters in the URL, so wrap `<ListPostsTable />` in `<Suspense>` too (nuqs reads the search params).

**Route handlers.** With `cacheComponents` on, `export const dynamic = …` in a route handler is rejected: remove it. Handlers are dynamic by default there; caching is opted into with `"use cache"`.

**The New button and the Edit action** go to `/posts/new` and `/posts/{id}/edit` through the provider's `navigate`: pass `navigate={router.push}` and make pages at those routes, or change `to` in the table file.

`ftg init` reads `next.config` and repeats the part that applies in its next steps.

## shadcn/ui

Forms are drawn with your project's own components through `ftg.ui.ts`, so they follow your theme and you can restyle them. `ftg init` checks for shadcn/ui, explains why it is needed, and offers to run `npx shadcn@latest init`; declining stops with nothing changed. If shadcn is present but components are missing, only those are added.

Tables draw with a few more components (`table checkbox dropdown-menu badge skeleton dialog`). `ftg init --tables` installs them up front; otherwise `ftg generate table --install-shadcn` adds what is missing, and `ftg create` offers to.

To move to another kit later (for example a company `@acme/ui` with the same components), change the imports in `ftg.ui.ts`. Nothing else imports the kit.

### Your own UI kit

A project that already has a design system can use it instead of shadcn/ui. Its kit exports every primitive of the contract under the contract's name (`Input`, `Select`, `SelectTrigger`, … and, for tables, `Table`, `Checkbox`, `DropdownMenu`, …), from one module:

```bash
ftg init --kit custom --ui @acme/ui/ftg
```

`ftg.config.ts` then records `ui: { kit: "custom", importPath: "@acme/ui/ftg" }`, and `ftg.ui.ts` imports the primitives from that module and checks them with `satisfies FtgUiContract`. No `components.json` is needed and the shadcn CLI never runs: not in `init`, not in `ftg generate table`, not in `ftg create`. When a project starts using tables, `ftg generate table` adds the table primitives to an `ftg.ui.ts` it wrote; an edited one is left alone, with `UI_KIT_INCOMPLETE` naming what to add. The kit is chosen once: a second `ftg init` keeps it, and `--kit shadcn` on a custom project is refused (`KIT_CHANGE`).

### Radix or Base UI

shadcn/ui comes in two flavours: built on Radix or on Base UI. `npx shadcn@latest init` now picks Base UI by default (`"style": "base-nova"` in `components.json`; `-b radix` gives `radix-nova`). Both work, and both draw with your own components, customised or not.

`ftg init` reads the style (or, without a telling style, the imports of your component files and your dependencies). For Radix, `ftg.ui.ts` lists the components as they are. For Base UI, the components whose API differs from the Radix flavour the engines speak go through a thin adapter from `ftg/base-ui`; the rest are listed as they are:

```ts
import { baseUi } from "ftg/base-ui";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
// …
export const ui = {
  Select: baseUi.Select(Select),
  SelectTrigger,
  // …
} satisfies FtgUiContract;
```

| Adapter | What it bridges |
| --- | --- |
| `Select`, `SelectItem` | Base UI reports `null` for "nothing chosen" (the engines use `""`) and shows the raw value in the trigger unless it is given the items' labels; the adapter collects them from the `SelectItem`s |
| `RadioGroup` | Base UI's value is `unknown`; the engines get a string |
| `Checkbox` | Radix's `checked="indeterminate"` is Base UI's separate `indeterminate` prop |
| `DropdownMenuTrigger` | Radix's `asChild` is Base UI's `render` prop |
| `DropdownMenuItem`, `DropdownMenuCheckboxItem` | Radix's `onSelect` is Base UI's `onClick`; `event.preventDefault()` still keeps the menu open |
| `DropdownMenuLabel` | Base UI only allows a menu label inside a group, so the label gets one (`DropdownMenuGroup` from your `dropdown-menu`) |

The adapters only translate props: every pixel is still drawn by your component, so your styling and changes stay. If something cannot be adapted, `ftg init` stops before writing anything: `BASE_UI_OUTDATED` when the components use the pre-1.0 package `@base-ui-components/react`, `BASE_UI_COMPONENT_INCOMPLETE` when an edited component file lacks an export an adapter needs. Each names the shadcn command that fixes it.

The built-in `date` widget is Gregorian. For the Persian calendar there is `jalali-date` (see below).

## Input types

The generator picks an input for each field from its type, its format, its name and what it is a list of. "By name only" means a form asks for it: change `widget` in the form file.

| Widget | What it is for | Picked for | `options` |
| --- | --- | --- | --- |
| `text` | One line of text | any text field with nothing more specific |  |
| `email` | Email address | `format: email` |  |
| `password` | Password | `format: password` |  |
| `phone` | Phone number; Persian and Arabic digits are normalized | name has phone, mobile or ends in tel |  |
| `textarea` | Long text | text longer than 255 characters |  |
| `url` | Web address | `format: uri` |  |
| `slug` | Address-safe name: lower case, dashes for spaces | field named `slug` or ending in `Slug` |  |
| `masked` | Text typed into a fixed pattern (card number, postal code) | by name only | `mask` (required): `#` digit, `A` letter, `*` either. `send: "masked"` keeps the pattern in what is sent |
| `otp` | A short code, one character per box | name has otp, verificationCode or oneTime | `length`, `kind: "any"` (digits only otherwise) |
| `color` | A colour as `#rrggbb` | `format: color`, or a name ending in color with a length of 7 |  |
| `number` | Integer or decimal | integer or number |  |
| `money` | Amount with its currency | `x-money` |  |
| `percent` | Number with a % sign; a field that allows nothing above 1 is typed as a percentage and sent as a fraction | number whose name has percent |  |
| `stepper` | Number with minus and plus buttons | by name only | `step` |
| `slider` | Number picked by dragging, between the field's minimum and maximum | by name only | `min`, `max`, `step` |
| `rating` | Whole number given as stars | integer named `rating` or `stars` with a maximum of at most 10 | `max` |
| `switch` | On/off | boolean |  |
| `radio` | One of a few choices | enum with up to five values |  |
| `segmented` | One of a few choices, as a row of joined buttons | by name only |  |
| `select` | One choice from a dropdown | enum with more than five values; a relation (`countryId`) |  |
| `tree-select` | One choice from a hierarchy; the data source returns each option with its `parent` | by name only | `leavesOnly` |
| `checkbox-group` | Several of a few choices | list of an enum with up to five values |  |
| `multi-select` | Several choices as chips with a dropdown to add more | list of a longer enum; a list of related IDs (`roleIds`) |  |
| `transfer-list` | Several choices in two lists, available and chosen | by name only |  |
| `tags` | Free values typed one at a time | list of text or numbers |  |
| `date` | Calendar day (Gregorian), sent as `YYYY-MM-DD` | `format: date` |  |
| `jalali-date` | Calendar day typed and picked in the Persian calendar, sent as a Gregorian `YYYY-MM-DD` | by name, or for every date field with `defaultWidgets` |  |
| `datetime` | Instant, typed in local time, sent as UTC | `format: date-time` |  |
| `time` | Time of day, `HH:mm` | `format: time` |  |
| `month` | A month of a year, `YYYY-MM` | `format: month` |  |
| `duration` | Hours and minutes; sent as ISO 8601 (`PT1H30M`) for text, as a number for a number field | `format: duration`; number whose name has duration | `unit`: `minutes`, `seconds` or `hours` |
| `line-items` | A list of objects as a grid of lines, with computed columns and totals | list of objects |  |
| `repeater` | A list of objects as cards, one small form per item | by name only (same `columns` as line-items) |  |
| `key-value` | Free pairs of a name and a value | object with `additionalProperties` |  |
| `group` | An object with fields of its own (an address), as a small form inside the form | object with fields | same `columns` as line-items |
| `lookup` | One record chosen by searching: a box that asks the API as you type | a reference whose list is paged and has a search parameter |  |
| `record-picker` | One record chosen in a dialog with a search box and a second line per record | by name only |  |
| `date-range` | Two days as one control. Sits on the first day; the last day keeps a `hidden` view | by name only | `end` (the field of the last day, required) |
| `file` | A file, chosen or dropped | `format: binary`, or a field with `x-file` | `accept`, `maxSize` (bytes), `upload` (an uploader's name) |
| `image` | A picture, shown small beside its name | a file field named like a picture (`avatar`, `logo`) or that accepts only images | as `file` |
| `hidden` | Kept and sent, never drawn (a version, an ID) | read-only fields, `version` |  |

Things worth knowing:

- **Options** go in the field view, next to `widget`: `{ name: "card", widget: "masked", options: { mask: "####-####-####-####" }, … }`. `ftg validate` reports a widget on a field it cannot hold (`WIDGET_TYPE_MISMATCH`) and a missing required option (`WIDGET_OPTION_MISSING`).
- **A project-wide choice** goes in `ftg.config.ts`: `defaultWidgets: { date: "jalali-date" }` makes every newly generated date field a Persian calendar; `{ "multi-select": "transfer-list" }` works the same way. Existing form files are not touched.
- **A list of IDs** (`roleIds`) is paired with the list of references it is read as (`roles: [{ id, name }]`), and loads its choices from the data source `role.options` (see [Choices from the API](#choices-from-the-api)).
- **A long list gets a search box.** When the list endpoint of a reference is paged and has a search parameter (`q`, `search`), the field is a `lookup`: it shows the first choices, then asks the endpoint for what is typed. An edit form shows the name behind the ID from the record it loaded, so the chosen record does not have to be on the first page. `record-picker` is the same in a dialog, with a second line per record (the generated loader uses `email`, `code` or `description` when the rows have one).
- **A reference not named after its records** (`accountManagerId` for a user): say where the choices come from in the spec with `x-options-from: listUsers` on the field. The loader and the search box follow.
- **Files, two ways** (pick one per API, as the backend rules say). *With the form:* a `multipart/form-data` endpoint with `format: binary` fields is sent as form data; your API client gets a `FormData` body and must pass it on as it is. *Upload first:* a field that keeps a file's ID or address (marked with `x-file`) sends the file at once through the uploader named in `options.upload` and keeps what comes back. Register uploaders on the provider: `uploaders={{ files: async (file) => ({ value: url }) }}`. `x-file: { accept, maxBytes }` becomes the input's limits.
- **A range of dates** is one control over two fields. Put `widget: "date-range", options: { end: "endDate" }` on the first day and change the last day's view to `widget: "hidden"`: both are sent under their own names, and an error of the last day shows under the control. `ftg validate` checks the pair.
- **An object with fields of its own** (`address: { street, city }`) is a `group`: one input per field, described by `columns` like a line of a list. Errors, also the server's (`address.city`), land under the field they name. An optional object nobody filled in is left out of the request.
- **Choices that depend on another field** (a city on its country): the spec says so with `x-depends-on`, the form file gets `dependsOn`, and the data source receives the form's values. When the other field changes, the choices are loaded again and a choice that is no longer offered is cleared.
- **`tree-select`** needs a data source whose options say where they sit: `{ value, label, parent }`.
- **`jalali-date`** opens its calendar under the box without a popover component, so it works with the UI kit the project already has. The same goes for `slider` (the browser's own range input) and the others: none of the inputs needs a new shadcn component.
- **Your own widget keeps its name.** If your project registered a widget before ftg had one with that name (`tags`, say), yours keeps drawing its fields after an upgrade and ftg's stands aside; `ftg validate` mentions it (`WIDGET_SHADOWS_BUILTIN`). The fourteen original ones (`text` … `line-items`) cannot be replaced.
- `examples/events-api.yaml` uses most of these.
- **What the text is comes before how long it may be.** A long web address (`format: uri`, `maxLength: 500`) is a `url` input, not a text area; only plain text without a format becomes a `textarea` for being longer than 255 characters.
- **To see them all, live:** `ftg preview --inputs` (see [Live preview](#live-preview)).

Two ways to add one:

- **In your project**, today: write a component that takes `WidgetProps`, export it from `src/ftg/registry/index.ts` under a name, list the name in `ftg.config.ts` (`registry.widgets`), and use `widget: "that-name"` in a form.
- **In this package**, for everyone: `npm run widget:new -- <name>`. See [docs/adding-a-widget.md](docs/adding-a-widget.md), which also states the backward-compatibility rules.

## Developing

```bash
npm install
npm test          # vitest: generators, CLI flows, the wizard, the engine in jsdom
npm run typecheck
npm run build     # tsup → dist/
```

## Not built yet

Searching inside a filter of a table or a list of several records (those load one page of choices). Grouping and a pivot worked out by the server: both need every row in the browser today, so they are offered only for endpoints that return the whole list (totals can come from the API). More than two columns per side of a pivot from the toolbar (the address takes any number). For permissions, from [docs/ftg-guard-integration.md](docs/ftg-guard-integration.md): the separate Guard packages, policy revisions, persona fixtures and bulk eligibility; ftg has the adapter, the rules and the checks, not a permission service.
