# Changelog

Versioning follows semver, with the rules in [docs/adding-a-widget.md](docs/adding-a-widget.md): new widgets, transforms and optional keys are minor releases; nothing released is removed or renamed outside a major.

## 0.17.0

Imports by absolute path. Additive: a project without the new key gets the same files as before.

- **`importStyle: "alias"`** in `ftg.config.ts`: every import between the project's files that ftg writes (models, API contracts, forms, tables, components, tests, feature and entity entries, option loaders) uses the project's tsconfig alias (`@/features/list-users/model/list-users.table`) instead of a relative path, for projects whose lint forbids relative imports. The imports of packages come first, then a blank line, then the project's own. Default `"relative"`: generated code is unchanged.
- `ALIAS_MISSING` when a file ftg writes lies outside every `paths` alias of tsconfig.json, with the alias to add. An `importStyle` other than `"relative"` or `"alias"` is `CONFIG_INVALID`.

## 0.16.0

Your own UI kit instead of shadcn/ui. Additive: a project on shadcn/ui behaves as before.

- **`ftg init --kit custom --ui <module>`** sets a project up with its own kit. `ftg.config.ts` records `ui: { kit: "custom", importPath }`; `ftg.ui.ts` imports every primitive under its contract name from that one module and checks it with `satisfies FtgUiContract`. No `components.json` is needed.
- **No shadcn step for a custom kit**: `ftg generate table` and `ftg create` never inspect or install shadcn/ui components for it. The table primitives are added to an `ftg.ui.ts` ftg wrote; an edited one is left alone, and `UI_KIT_INCOMPLETE` names what to add. `ftg doctor` already skipped the shadcn checks for a custom kit.
- The kit is chosen once. A second `ftg init` keeps it; `--kit shadcn` on a custom project is refused with `KIT_CHANGE`. `--ui` must be an import specifier (`INVALID_UI_MODULE` for a relative path).
- The init result has `kit`; `shadcn` is present only for a shadcn/ui project.
- **`entityImports: "entry"`** in `ftg.config.ts`: generated forms and tables import their model from the entity's public entry (`entities/user`) instead of the model file, for projects whose lint allows a unit to be imported only through its `index.ts`. Default `"file"`: generated code is unchanged.

## 0.15.0

Templates: one arrangement for many forms or tables. Additive: a project without templates behaves as before, and a form or table that uses one is an ordinary schema to the engines.

- **`defineTemplate` and `fromTemplate`** (from `ftg`). A template (`src/ftg/templates/<name>.template.ts`) holds what screens share: a form's layout, sections and rules; a table's column order, features, row actions, page size, density and sort. A screen that uses it keeps its own fields or columns and names the template, a version, and its parameters.
- **Parameters** with types: one field (`kind: "field"`, with the `type` and `format` the field must have), several (`"fields"`), or a value (`"value"`: a route, a number, a switch, with `default` and `choices`). `optional` ones may be left out, and what needs them is then left out too: a row action without its route, a rule without its field.
- **Places**: `{ param: "title", span: 2 }` puts the field a parameter names with settings on it; `{ rest: true }` takes the fields no parameter named, optionally only those of a type, widget or cell. A form never loses a field; a table hides the columns a template has no place for.
- **A table takes only what its API can do**: a feature the endpoint cannot support, a delete action without a `DELETE` endpoint and a sort the API does not offer are left out, not errors.
- **Overrides** per screen, which win over the template: layout, section titles, fields and added rules for a form; columns, features, row actions, page size, density and sort for a table.
- **Versions.** A template keeps numbered versions and each screen names one. `ftg template upgrade <name>` shows what changes on each screen and moves the ones that fit; a screen that cannot answer what a new version asks stays where it is.
- **Commands**: `ftg template list`, `extract` (make a template from screens that look alike: shared fields become parameters, a route that differs becomes a value parameter), `apply`, `upgrade`, `detach` (back to a schema of its own that draws the same). All take `--json`; the ones that write take `--dry-run`.
- **`ftg validate`** checks template files and every screen on one, each problem with its fix: `TEMPLATE_PARAM_MISSING`, `TEMPLATE_PARAM_TYPE` (with the fields that would fit), `TEMPLATE_PARAM_FIELD_UNKNOWN`, `TEMPLATE_VERSION_UNKNOWN`, `TEMPLATE_OUTDATED`, `TEMPLATE_UNUSED` and more. A usage that does not fit still draws every field. `ftg doctor` lists screens on an old version and templates nothing uses.
- `defineFieldPreset` and `defineColumnPreset`: typed constants for one field's or column's settings, spread into a view.
- `FormDef` and `TableDef` gain an optional `template: { name, version }`, set by `fromTemplate`.
- The guide is [docs/templates.md](docs/templates.md).

The AI skill:

- A new reference, `reference/templates.md`: how to recognise a screen on a template, which request needs which command, the shapes, the results.
- `SKILL.md` gains "Work with the fewest steps": which command answers a question about the project so files need not be read, batching, and when to stop.

485 tests pass.

## 0.14.0

Permissions, further, and three commands that look at a project as a whole. Additive: a project that uses none of it behaves as before.

Permissions:

- **A rule for a section of a form** (`sections` in the access file; `ftg access set <entity> --section <id> --view <key>`, or `<operationId>:<id>` for one form). A hidden section is not drawn, and its fields are neither checked nor sent.
- **A rule for a named part of a table** (`slots`; `--slot`): the row details a `row-expand` feature names.
- **Another user never sees what was loaded for the one before.** The permission adapter may say who its answers are for (`useScope`; `permissions.set(keys, scope)` and `setScope` on the store). The scope is part of every table query key; when it changes, the old queries are cancelled and removed, tables start over, and forms read their record again and drop what was typed.
- **Strict mode** (`access: { strict: true }` in `ftg.config.ts`): `ftg validate` fails with `ACCESS_UNDECLARED` for every form, table and action that has no rule, is not covered by the entity's, and is not declared open (`public` in the access file; `ftg access set <entity> --public <names>`).
- **`ftg access inventory`**: every place a rule can apply, with what it needs or that it is open, and what nothing has been said about.

Commands:

- **`ftg doctor`** checks installation, the UI kit, the stylesheet, stale or missing specs, that generated choices and access rules are imported by the app, tests, preview, the AI skill, and runs validate. Each problem has its fix; exit code 1 when something does not work.
- **`ftg api diff`** compares the spec now with the generated contracts, endpoint by endpoint, and marks what breaks what is generated today. `--from` for another spec, `--exit-code` for CI. It writes nothing.
- **Entities in a shared package of a monorepo:** `paths.entity` may point outside the app, and `imports` in `ftg.config.ts` says how that folder is imported (`{ "../../packages/domain/src": "@acme/domain" }`).

Table query keys now start `["ftg", <scope>, <api>, <entity>, …]` (the scope is `""` when the app gives none). Code that invalidated ftg's queries by the old prefix `["ftg", <api>, <entity>]` should use `["ftg"]` or the new one.

## 0.13.0

Tables and lines, further. Everything here is additive: tables and forms already generated behave as before.

Tables:

- **Grouping by more than one column.** "Then by" on the toolbar and "Then group by this column" in a column's menu; each level has its own heading, count and totals. `state.group` and `grouping`'s `options.by` take several names.
- **A pivot by two columns per side** ("Then down the side", "Then across the top").
- **Rows loaded when their parent is opened:** `tree` with `options.load` (and `hasChildren`). `QueryDef.children` is read from the spec (`GET /…/{id}/children`), and with it the tree feature is offered for rows that do not hold their children.
- **Totals from the API** (`response.totalsPath`, read from an object named `totals`, `sums` or `aggregates` in the list's answer): a real total for a paged table.
- **What is open is part of the URL:** groups, parent rows and row details (`state.open`). Opening one no longer sends a paged table back to its first page.

Editing rows:

- **Arrow keys** move between the cells being edited; Alt with an arrow always moves.
- **A conflict (`409`/`412`) asks whose version stays:** "Load the latest" or "Save mine anyway" (read again, then saved against the new version).
- **One request for a batch** when the spec has a `PATCH`/`PUT` on the list with a list of rows as its body (`QueryDef.bulkUpdate`); per-row errors land on their cells.
- **A warning before leaving** with unsaved changes, for rows being edited; `warnOnLeave` on `<FtgForm>` for forms.

Lines in a form:

- **Rules per line** on a column: `visibleWhen`, `disabledWhen`, `requiredWhen`, read from the same line. A hidden cell is neither checked nor sent.
- **Reordering:** `options: { reorder: true }` on `line-items` and `repeater`.
- **A list inside a line:** generated as cards with the inner list inside each; transforms and labels reach one level further down.

Changed wording: the message for a conflict on a row is now "Someone else changed this row while you were editing it." (`ftg.table.conflict`); forms keep `ftg.form.conflict`.

## 0.12.0

The inputs that are more than one box.

- **`lookup`:** one record chosen by searching. The data source receives what is typed (`search`); a generated one sends it through the list endpoint's search parameter. Picked for a reference whose list is paged and searchable, which until now got a dropdown of one page. An edit form shows the chosen record's name from the record it loaded.
- **`record-picker`:** the same in a dialog, with a second line per record (`Option.description`). By name.
- **`file` and `image`:** chosen or dropped. A `binary` field of a `multipart/form-data` endpoint keeps the file, and the form is sent as form data (`OperationDef.encoding`); any other field sends the file first through an uploader named in `options.upload` (new provider prop `uploaders`) and keeps what comes back. `x-file` in the spec becomes the limits.
- **`date-range`:** two days as one control over two fields; the last day keeps a `hidden` view. By name.
- **`group`:** an object with fields of its own (an address) as a small form inside the form. Picked for such objects, which until now fell back to a text box. Errors, also the server's, land under the field they name.
- **`x-options-from`** on a field says which list its records come from when its name does not (`accountManagerId` → `listUsers`).
- Titles and `x-enum-labels` of fields inside an object or a line of a list now reach their labels.
- For widgets: `WidgetMeta.fields` (other fields a widget covers), `props.form` (values, set, error, record), `registry.uploaders`, and transform `fields` (steps for the fields of one object). The UI contract's `Input` may get `min`, `max`, `role` and three `aria-` attributes (shadcn's input takes them).
- `ftg validate`: `FILE_NEEDS_UPLOADER`, `UPLOADER_UNREGISTERED`, `WIDGET_FIELD_UNKNOWN`, `WIDGET_FIELD_NOT_IN_FORM`. `fillForm` fills all six. `examples/crm-api.yaml` uses them.
- The API client now may receive a `FormData` body (only from a form of a multipart endpoint): pass it on without a JSON content type.

## 0.11.0

What a first real project ran into (a blog: posts with a category, an author and tags, in a new Next.js 16 app), and shadcn/ui on Base UI.

Choices from the API:

- **Data sources are generated.** For a field or filter that points at another record, ftg looks for that record's list endpoint in the spec (`category.options` → `GET /categories`) and writes how to load its choices: `entities/<entity>/api/<name>.options.gen.ts` per source, and one list of them all, `src/ftg/options.gen.ts`, for the provider's new `options` prop. Requests go through the project's own API client. A data source of the same name in `dataSources` replaces a generated one. `examples/blog-api.yaml` shows it.
- **One rule for the names:** the field without its `Id` or `Ids`, then `.options`. A list of IDs used to be named after the read field (`roles.options`); it is now `role.options`, the same source a single `roleId` uses. Forms already generated keep the names they have.
- **What is left is said once.** Sources with no list endpoint are named in one warning with the lines to paste (`DATA_SOURCES_TO_REGISTER`), and `ftg validate` no longer warns about the generated ones.

Tables:

- **A filter by another record is a dropdown.** A `<name>Id` query parameter beside a reference `<name>` on the rows (or a list of them) is a select backed by `<name>.options`, in place of a text box for an ID. `FilterView` gains `dataSource`.
- **A `list` cell** for lists of references (`tags`) and of plain values: the names side by side, in the tooltip and in the CSV export. Such lists got no column before.
- **A `create` feature:** a "New" button, on by default when the list's path has a `POST`. It goes to `options.to` (`/posts/new`) through `navigate`, and is not drawn for a user without permission for that endpoint. `QueryDef` gains `create`.
- **Hiding a column no longer fails the generated table test.** The test reads the columns from the table file when it runs; what it checks about one column is skipped once that column is hidden.

Forms:

- **Format before length when an input is picked.** `coverImageUrl` (`format: uri`, `maxLength: 500`) gets `url`, not `textarea`; only plain text becomes a text area for being long.
- **An edit form loads its record once.** It was fetched twice per mount in development (React runs effects twice there) and again whenever the provider was given a new `apis` object.

Setup:

- **Installable from git.** `prepare` builds the package, so `npm i github:sina-developer/FTG-CLI` gives a working install. The README has an Install section.
- **One answer for Tailwind,** and `ftg init` gives it itself: it adds `@import "ftg/styles.css";` to the global stylesheet after `@import "tailwindcss";`. The `@source` instruction is gone.
- **Next.js.** A README section with the page patterns, including what `cacheComponents` (the default of new Next.js 16 apps) needs: `params` read under `<Suspense>`, no `export const dynamic` in route handlers. `ftg init` reads `next.config` and says which applies.
- **`ftg preview` without a PostCSS config.** When the project does not run Tailwind through PostCSS, the preview loads `@tailwindcss/vite` or `@tailwindcss/postcss` from the project by itself; with neither it opens unstyled and says what to install (`PREVIEW_UNSTYLED`). The result has `tailwind`.
- **A Vitest config for the generated tests.** A project with Vitest and no config gets a minimal `vitest.config.mts`, once: `jsdom`, JSX compiled whatever tsconfig says, the `@/…` aliases.
- **`ftg validate` waits for a command that is writing.** Run beside `ftg generate`, it could read a contract that already had a new field and a form that did not yet, and report errors that were gone a second later. This is the likely cause of the one-off `FIELD_MISSING` report; it could not be reproduced, and nothing else in how files are read can go stale.

shadcn/ui on Base UI, and the table components installed when asked:

- `ftg init` works in projects whose shadcn/ui components are built on Base UI, which `npx shadcn@latest init` now picks by default (`"style": "base-nova"`). The base is read from the style in `components.json` (`base-…` or `radix-…`), else from the imports of the component files, else from the dependencies; older styles (`new-york`, `default`) are Radix.
- For Base UI, `ftg.ui.ts` wraps the components whose API differs with adapters from the new entry `ftg/base-ui`: `Select` and `SelectItem` (`null` ↔ `""`, item labels for the trigger), `RadioGroup` (string values), `Checkbox` (`indeterminate`), `DropdownMenuTrigger` (`asChild` → `render`), `DropdownMenuItem` and `DropdownMenuCheckboxItem` (`onSelect` → `onClick`), `DropdownMenuLabel` (wrapped in a `DropdownMenuGroup`). Everything else is listed as it is, and the project's own components still draw everything.
- When Base UI cannot be adapted, `ftg init`, `ftg generate table` and `ftg create` stop before writing, with `BASE_UI_OUTDATED` (pre-1.0 `@base-ui-components/react`) or `BASE_UI_COMPONENT_INCOMPLETE` (a component file lacks an export an adapter needs), and the shadcn command that fixes it.
- `ftg generate table --install-shadcn` adds the components tables draw with (`table checkbox dropdown-menu badge skeleton dialog`) instead of failing with `UI_COMPONENTS_MISSING`. `ftg init --tables` installs them up front.
- Running `ftg init` again in a project that already has tables keeps the table parts in a rewritten `ftg.ui.ts` (and installs their components if missing), without `--tables`.
- `ftg generate table` adds the table parts to a Base UI `ftg.ui.ts` with their adapters; for a hand-edited file it lists the adapter lines to add.
- Nothing changes for Radix projects: the UI contract and the Radix `ftg.ui.ts` are the same as before.

## 0.10.0

A gallery of every input type.

- `ftg preview --inputs` opens one page with all the input types, drawn with the project's components and theme. Each has examples you can type into, the request body it would send right now (worked out through the same transforms and validation a generated form uses), and the lines to write in a form file. It needs nothing generated. The interactive `ftg preview` offers it as "All input types".
- The page has switches for sample values, disabled inputs, an error under every input and the code; a search; and dark mode, RTL and the engine's Persian texts in the page bar.
- New entry `ftg/gallery` with `<FtgGallery>`, the same page as a component. Rendered inside a project's own `<FtgProvider>` it also shows the project's widgets, with the examples passed in `stories`. The examples of the built-ins are exported as `galleryStories`.
- A test fails when a widget is added without an example, so the gallery cannot fall behind.
- `--inputs` is the only new flag. Nothing existing changes: no schema key, no UI contract primitive, no generated file.

## 0.9.0

Twenty-one more input types.

- **Several choices:** `checkbox-group` (a short enum), `multi-select` (chips and a dropdown), `transfer-list` (two lists), `tags` (free values).
- **One choice:** `segmented` (joined buttons), `tree-select` (a hierarchy; options carry `parent`).
- **Dates and time:** `jalali-date` (typed and picked in the Persian calendar, sent as a Gregorian day), `time`, `month`, `duration` (hours and minutes; ISO 8601 text or a number of minutes, seconds or hours).
- **Numbers:** `percent` (a fraction field is typed as a percentage), `slider`, `stepper`, `rating`.
- **Text:** `masked` (a fixed pattern such as a card number), `otp` (one character per box), `color`, `url`, `slug`.
- **Structured values:** `repeater` (a list of objects as cards, with the same columns as `line-items`), `key-value` (free pairs for a map).
- None of them needs a new UI kit component: `ftg init` installs nothing more, and existing `ftg.ui.ts` files keep working.

What the generator now does on its own (existing form files are not touched; only new generations differ):

- A list of an enum becomes `checkbox-group` or `multi-select`, a list of text or numbers `tags`. Until now these fell back to a text box.
- A list of IDs (`roleIds`) is paired with the list of references it is read as (`roles`), gets a `multi-select` with the data source `roles.options`, and is prefilled through the new `nestedIds` transform.
- `format: time`, `month`, `duration`, `uri` and `color` get `time`, `month`, `duration`, `url` and `color`. A number named `…Percent` gets `percent`, a `rating` of at most 10 gets stars, `slug` gets `slug`, a field named like a one-time code gets `otp`, and an integer named `duration…` gets `duration`.
- An object with `additionalProperties` and no fields of its own is a map: the Model records what its values are (`additional`), validates them, and the form gets `key-value`.
- `x-depends-on` on a field becomes `dependsOn` in the form.

Also new:

- `defaultWidgets` in `ftg.config.ts` swaps the widget the generator picks: `{ date: "jalali-date" }` gives every newly generated date field a Persian calendar.
- Widget metas can say which kinds of field they hold (`types`), which options they need (`requires`), what options a new view starts with (`options`) and that they take the full row (`wide`). `ftg validate` reports `WIDGET_TYPE_MISMATCH`, `WIDGET_OPTION_MISSING` and `DEFAULT_WIDGET_UNKNOWN`.
- `fillForm` in `ftg/testing` fills every new input, so generated tests cover forms that use them. `examples/events-api.yaml` is a spec that uses most of them.
- Transforms `nestedIds` and `scale`. An `Option` may carry `parent`. The UI contract's `SelectValue` may get `children` and `SelectItem` `disabled`, and `Input` may get `maxLength`, `onFocus`, `onKeyDown` and `onPaste` (shadcn's components already take them).

Changed behaviour, on purpose:

- A field with `dependsOn` now lets go of its value when the field it depends on changes and the new choices no longer offer it. Before, the stale choice stayed selected and was sent.

Backward compatibility:

- **A built-in never takes over a name your project already uses.** If your project registered its own `tags`, `multi-select`, `jalali-date` or any other name that is now built in, yours keeps drawing its fields exactly as before: ftg's widget of that name, and everything that comes with it (empty value, transforms, checks), stands aside in your project. `ftg validate` says so with the warning `WIDGET_SHADOWS_BUILTIN`; remove your widget from the registry to use ftg's. This holds for every built-in added from now on. The fourteen original ones still cannot be replaced, as before, and a project widget with one of their names now gets the warning `WIDGET_NAME_FIXED` instead of being ignored silently.

## 0.8.1

The repository stands on its own.

- The documents ftg is built from now live in `docs/` and ship with the package: `openapi-backend-rules.md` (what a spec must follow), `Front-Structure.md` (the folder structure generated code follows), `forms-tables-system.md` and `ftg-guard-integration.md` (the designs).
- CLI messages that send you to the backend rules name the file in the package (`docs/openapi-backend-rules.md in the ftg package, section …`).
- Nothing in the repository refers to files outside it any more.
- Fixed: the search box of a table could be overwritten by its own earlier value arriving late from the URL, undoing what was typed (or cleared) in the meantime.

## 0.8.0

A skill for AI assistants.

- The package ships a skill (`skill/SKILL.md` and five reference files) that teaches an AI coding assistant how to work with ftg in a project: generate instead of hand-writing, never edit `*.gen.ts`, use flags and `--json`, run `ftg validate` after every change, where files go, how to wire the provider, and how forms, tables and permissions are changed.
- `ftg init` installs it into `.claude/skills/ftg/` with the rest of the wiring (`--no-skill` to skip).
- New command `ftg skill`: installs or updates the skill in an existing project. A file that is still as ftg wrote it is updated quietly; one edited by hand is a conflict (`--on-conflict keep|replace|new`). `--agents` adds a short pointer to the skill in `AGENTS.md`, inside a marked block, for assistants that read that file. `--dir` changes the folder.
- Tests keep the skill true: every table feature, widget, cell and layout must be named in it, and every command and flag it mentions must exist in the CLI.

## 0.7.0

Saving only what changed.

- A form generated from a `PATCH` endpoint sends only the fields the user changed. A field that is not sent means "leave it as it is", so nothing the user did not touch (or may not change) can be overwritten. Typing the old value back is not a change; a field the user emptied is sent as empty.
- Fields that exist only to be sent back, such as the `version` a record was read with, always go along (`alwaysSend` on the endpoint, filled in by the generator).
- When nothing was changed, no request is made and the form says "Nothing was changed."
- Rows edited in a table (`row-edit`, `batch-edit`) follow the same rule, and are now saved through the entity's `PATCH` endpoint when the API has one, `PUT` otherwise. A row saved without a change makes no request.
- New on an endpoint description: `partial` (set for PATCH; can be set by hand in the api file for a PUT that accepts part of a record, or switched off), `alwaysSend`, and `ignoresUnauthorizedFields`.
- `ftg validate` warns (`ACCESS_FULL_UPDATE`) when an endpoint that takes the whole record is used on an entity with limited fields, unless the api file says the API keeps the stored value of a missing field (`ignoresUnauthorizedFields: true`). A limited required field is no longer flagged for requests that send only what changed.
- Generated tests of a PATCH form change one field and expect exactly that field in the request, and check that an unchanged form sends nothing.
- Forms and tables of `POST` and `PUT` endpoints send what they always did.

## 0.6.0

Tables, stage 4: a pivot view and editing many rows at once. Both are table features, off until chosen.

- `pivot`: a "Pivot" button swaps the rows for a summary. One groupable column goes down the side, another across the top, and each cell holds a column's total (its `aggregate`) or a count of rows, with totals for every row and column. The user picks all three; the choice is kept in the URL (`pivot=region~channel~amount`). Search and filters still apply. Offered only where the whole list is loaded, and only when two columns are `groupable`.
- `batch-edit`: an "Edit rows" button turns every row into inputs. Changed cells are marked and counted, changes are kept while paging, sorting and filtering, and "Save changes" checks every changed row against the Model, shows old and new values for review, then saves the rows one after another through the entity's update endpoint. Rows that fail keep what was typed, with the reason on the cell or the row; the rest are saved. A row's changes can be undone on their own.
- `row-edit` and `batch-edit` use the same `edit` block of the table and cannot be on together.
- A yes/no column now lists "Yes" before "No" when it is grouped or pivoted by.
- `ftg validate`: pivot options that name columns the table does not have, a pivot with fewer than two groupable columns, batch editing without the endpoint description.
- Generated tests cover both: a batch edit goes through the review step before anything is sent, and a pivot is opened and closed.

## 0.5.0

Stage 3: lines inside forms, and editing a table row in place. Existing forms and tables are unchanged.

- New widget `line-items`: a grid for a field that is a list of objects (invoice lines, order items). One row per line, one column per field of a line with the widget it would get in a form, add and remove, a totals row, and computed columns (`compute: { kind: "product", of: ["quantity", "unitPrice"] }`). `ftg generate form` picks it for such fields, and adds a line total and a grand total when a line has a quantity and a unit price.
- Lines go through the same steps as the form: the new `items` transform runs a list of steps on every line (cents on the wire, dollars in the input; empty to null), and validation comes from the Model. An error is shown on the cell it belongs to, for client checks and for server errors such as `lines.2.quantity`.
- New table feature `row-edit`: a pencil on each row turns its cells into inputs. The whole row is checked against the Model and saved through the entity's `PUT` (or `PATCH`) endpoint; Enter saves, Escape cancels; server validation errors land on their cells and a conflict (409) keeps what was typed. The saved row is shown at once and the list is loaded again. Field permissions, a row's own `capabilities.update` and the endpoint's permission are honoured.
- `ftg generate table --features …+row-edit` describes the update endpoint in the table's api file and writes an `edit` block into the table. `QueryDef.update` is new. The feature is offered only where the API can save one row.
- Custom row actions (`kind: "custom"`): `confirm` now asks before running, the list is loaded again when the handler is done, and a handler that throws is reported above the table.
- `ftg validate`: columns of a list that are not fields of a line, a computed column worked out from unknown fields, an edit block that is missing or names fields the endpoint does not have.
- Generated tests: forms with lines add a line and fill its cells (`fillForm` accepts a list of lines); tables with `row-edit` edit a row and check the request. The sample backend saves rows.
- An input left empty in a required number field now says "Required" instead of "Invalid value".
- Widget props gained `errors` and `registry` (both optional), for widgets that draw other widgets.
- New example spec: `examples/sales-api.yaml` (invoices with lines).

## 0.4.0

Tables, stage 2: totals, grouping, tree rows and row details. All four are table features like the others: off by default, chosen per table, and existing tables are unchanged.

- `totals`: a row at the bottom with each column's `aggregate` (`sum`, `avg`, `min`, `max`, `count`). It covers every matching row when the browser has the whole list, and says "Total of this page" or "Total of loaded rows" when it does not. Money in several currencies gets one total per currency.
- `grouping`: a "Group by" menu (and an item in each groupable column's menu) for lists the API returns whole. Groups open and close, show their row count and totals, and can be selected as one. The group is part of the URL. While grouped, every group is on screen: pages are not used, and a list of more than 500 rows starts with its groups closed.
- `tree`: rows nested under their parents, read from a list of children in each row or from a field naming the parent. One level is open at the start; "Expand all" opens the rest. Searching keeps a match's parents, sorting orders each level, pages count top-level rows, and selecting a parent selects what is under it.
- `row-expand`: a plus sign opens a panel under the row with the hidden columns in full, the columns the table lists, or a component registered in `<FtgProvider rowDetails>`.
- A table draws only the rows in view as soon as it has more than 200 lines to draw, with or without `virtual-scroll`, so opening a group of thousands of rows stays fast.
- All four work under `virtual-scroll`: 10,000 grouped rows with details open still draw only what is in view.
- New on a column: `aggregate` and `groupable`. `ftg generate table` sets them (sums for amounts and quantities, groupable for choices, yes/no and references) when totals or grouping is chosen, and writes where a tree's children are.
- `ftg validate` checks the new options: a tree without a source, a group or details column that does not exist, grouping on a paged endpoint, a sum of something that is not a number.
- Generated tests cover the new features. `ftg preview` and the sample backend nest sample rows for tables with tree rows.
- A feature's `available` now also receives the row schema (`context.model`), and a conflict can say why (`conflictReason`).
- Fixed: a table on an endpoint that returns the whole list, without `pagination` or `virtual-scroll`, showed only its first page of rows with no way to reach the rest. It now shows every row.
- New example spec: `examples/ledger-api.yaml` (a chart of accounts as a tree, departments that name their parent).

## 0.3.0

Permissions.

- Access rules per entity (`defineAccess`, one `<entity>.access.ts` beside the model): who can see the entity, use each endpoint, see and change each field, and use each row action or table tool. A requirement is one key, all of several or any of several.
- Forms: a field the user may not see is hidden, one they may not change is read-only, and neither is validated or sent. A record can lock itself (`capabilities.update: false`).
- Tables: columns and their filters are removed, single cells are blanked per row for record-scoped fields (in exports too), row actions and table tools are taken away, bulk actions skip rows that do not allow them.
- Permissions come from the app at runtime through an adapter on `<FtgProvider permissions>`: `createPermissionStore()` for keys fetched per user (screens follow `set`, `setStatus`, `reset`), `createStaticPermissions()` for tests. Deny by default: rules without an adapter, or with permissions still loading, show nothing protected.
- CLI: `ftg access set` (flags, or questions in a terminal), `ftg access remove`, `ftg access list`, `ftg access sync`. Writes the access file and the index `access.gen.ts`; forms and tables need no edits.
- `ftg validate` checks access files: rules that match no field or endpoint, malformed requirements, rules the app does not load, keys outside `registry.permissionKeys`, limited fields that an endpoint requires.
- Projects without access files are unaffected. `ftg validate --json` gained `checked.access`.
- Table headers: a column's options button always sits at that column's trailing edge (number columns used to put it at the leading edge, beside the previous column's button), and the edge of a resizable column is drawn all the time, not only under the pointer.

## 0.2.0

Tables, stage 1.

- Table engine (`ftg/table`): `FtgTable` on TanStack Table v9, TanStack Query and nuqs. Server and in-browser paging, sorting, search and filters; view state in the URL; row actions with delete confirmation; bulk actions.
- Table features, chosen per table and pluggable like widgets: `search`, `column-search`, `filters`, `view`, `refresh`, `export`, `bulk-actions`, `pagination`, `row-count`, `column-resize`, `column-reorder`, `column-pin`, `row-selection`, `virtual-scroll`. `npm run table-feature:new` scaffolds a new one.
- The user's column layout (widths, order, hidden, pinned, density) is remembered per table.
- Virtual scrolling for 10,000+ rows, with page-by-page loading on paged APIs.
- Cells: `text`, `number`, `money`, `date`, `datetime`, `badge`, `boolean`, `email`, `link`.
- CLI: `ftg generate table`, tables in `ftg create` with a feature picker and a terminal sketch, table checks in `ftg validate`.
- Generated tests and the live preview cover tables too (`ftg preview <table feature>`, and "Open live preview" at the wizard's features step).
- UI contract: optional table primitives (Table, Checkbox, DropdownMenu, Badge, Skeleton, Dialog). Form-only projects are unaffected.
- `ftg/testing`: `createSampleApi` and `sampleRows`, a stand-in backend that follows a table's api definition.

## 0.1.0

First version.

- Core: `defineModel`, `defineForm`, `extendModel`, `defineConfig`, read/write shapes, built-in transforms (`copy`, `nestedId`, `emptyToNull`, `moneyUnits`, `normalizeDigits`, `normalizeText`, `datetimeUtc`), Model → Zod validation, the UI contract. Schema format 1.
- Form engine (`ftg/form`): `FtgProvider`, `FtgForm`; grid, tabs and wizard layouts; rules (`visibleWhen`, `disabledWhen`, `requiredWhen`); create and edit modes; server validation errors mapped onto fields; English and Persian engine messages.
- Widgets: `text`, `email`, `password`, `phone`, `textarea`, `number`, `money`, `select`, `radio`, `switch`, `date`, `datetime`, `hidden`.
- CLI: `ftg init`, `ftg create`, `ftg generate form`, `ftg validate`.
- Model and API are separate: the entity model is one object with the schema only; each feature has its own api definition (`defineOperation`, `extendOperation`) with the endpoint, request shape and transforms.
- Live preview: `ftg preview <feature>` and a live option in `ftg create`, served by the project's own Vite with its components and stylesheet.
- Fixed: a parent re-rendering with new prop objects no longer resets a form or reloads its option lists.
- Generated tests: one test file per form (Vitest or Jest, Testing Library, MSW) and the `ftg/testing` helpers. `--no-tests` skips them.
- `select` and `radio` report a number for numeric fields (integer IDs).
- Layout: each form is generated into its own feature folder and each model into its entity folder (`paths.feature`, `paths.entity`); the `ftg` folder holds only UI kit, API conventions and registry.
