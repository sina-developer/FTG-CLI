# Forms and Tables System — Design Doc

Oct 1, 2026 · @Sina

## Overview

Forms and tables are described as typed, serializable schemas and rendered by neutral engines that draw only through the company UI kit. A project installs the `@ftg/*` packages, injects its `@acme/ui` once, and builds screens from schemas, reusable project templates, or schemas generated from an API spec or sample payloads.

The system has to cover:

- Neutral form and table engines usable by any project of any company, styled only through the company UI kit and its tokens.
- A single data model per resource, shared by the form, the table, validation and the API client, with separate read and write shapes.
- Templates defined mid-development: a repeated pattern becomes a parameterized template instead of copied code.
- Generation from OpenAPI or sample JSON: Model, default View and translation keys in one command, regenerable without losing hand edits.
- Advanced tables: server and client modes, inline editing, grouping, tree data, bulk actions, export, responsive layout, virtualization.
- Escape hatches at every level, so a screen the schema cannot express never forces leaving the system.
- Several backends per project, each with its own spec and conventions.
- A deterministic CLI driven by humans, CI and AI skills.
- i18n with a built-in default, replaceable by the project's library; Persian input normalization and calendars; RTL; Next.js first, Vite supported.
- Optional permissions through the Guard packages, opt-in per project: see [ftg-guard-integration.md](ftg-guard-integration.md).

Stack: React, TypeScript, react-hook-form + Zod, TanStack Table + TanStack Virtual, TanStack Query (React Query), nuqs, Tailwind CSS v4 (through the UI kit), pnpm + Turborepo, Changesets, Storybook.

```mermaid
flowchart LR
  subgraph gen [Generation · ftg CLI]
    A["OpenAPI spec<br/>or sample JSON"]
    B["Normalize to IR<br/>deterministic"]
    C["Model .gen<br/>Zod + types"]
    D["Default View .gen<br/>widget rules"]
  end
  subgraph project [Project]
    T["Project templates"]
    S["Schema<br/>Model + View + Behavior"]
  end
  subgraph runtime [Runtime]
    U["acme/ui<br/>via UI contract"]
    Q["Conventions adapter<br/>+ React Query"]
    E["ftg/form · ftg/table<br/>engines"]
  end
  R["Screens in<br/>Next.js / Vite apps"]
  A --> B
  B --> C
  B --> D
  C --> S
  D --> S
  T --> S
  S --> E
  U --> E
  Q --> E
  E --> R
```

The engines know nothing about any company; the UI kit knows nothing about forms. The project wires the two together once.

## Architecture

The packages live in the same central monorepo as the theme system, so they reuse its Storybook, its company × mode × direction visual regression matrix and its CI. Unlike company UI packages they are neutral and published once, to a single shared registry every project can reach.

```
packages/
  ftg-data-core/     # Model, IR, registries, UI contract, i18n, conventions, query layer
  ftg-form/          # form engine, layouts, wizard, rules
  ftg-table/         # table engine, filters, URL state, editing, grouping, tree
  ftg-cli/           # `ftg` CLI + AI skills installed by `ftg init`
  ftg-testing/       # fixtures from Models, MSW handlers from specs, test helpers
examples/
  next-app/          # Next.js App Router reference project (CI)
  vite-app/          # Vite + React Router reference project (CI)
```

| Package           | Published?             | Contains                                                                     |
| ----------------- | ---------------------- | ---------------------------------------------------------------------------- |
| `@ftg/data-core`  | Yes, shared registry   | Model types, field widgets, registries, UI contract, `t`, conventions, query |
| `@ftg/form`       | Yes, shared registry   | Form engine, sections, grid, tabs, wizard, rule evaluator                    |
| `@ftg/table`      | Yes, shared registry   | Table engine, columns, filters, inline editing, grouping, tree, bulk actions |
| `@ftg/cli`        | Yes, shared registry   | `ftg` bin, generators, template tooling, skills                              |
| `@ftg/testing`    | Yes, shared registry   | Fixture generator, MSW handler generator, form and table test helpers (dev dependency) |
| `@acme/ui`        | Company registry       | Unchanged; the UI kit from the theme system                                  |

`data-core` exists because forms and tables share the Model, formatters, i18n, the conventions adapter and the field widgets: inline table editors are the same widgets the form uses.

### Inside a project

Generated code follows the feature-first, domain-oriented structure in [Front-Structure.md](Front-Structure.md): a form is a user workflow and lives in its own feature; a Model is shared by the features of one entity and lives in that entity. Only domain-neutral wiring lives in the `ftg` folder.

```
ftg.config.ts                   # locale, named APIs, registry names, path templates (project root)
src/
  features/
    create-user/                # one feature per form
      index.ts                  # public exports
      model/create-user.form.ts # View + Behavior (or a template usage)
      api/create-user.api.gen.ts # endpoint, write shape, transforms; generated, never edited
      api/create-user.api.ts    # hand overrides on the generated api definition
      ui/create-user-form.tsx   # thin component that renders the form
      ui/create-user-form.test.tsx # generated test: renders, required errors, write payload, server errors
    update-user/
      ...
  entities/
    user/
      index.ts                  # public exports
      model/user.model.gen.ts   # the entity schema (read shape) only; generated, never edited
      model/user.model.ts       # hand overrides on the generated schema
      model/user.source.json    # provenance: spec, operations, features, hashes, confidence
  ftg/                          # wiring only, no domain code
    ftg.ui.ts                   # UI contract injection (generated by `ftg init`)
    apis/
      core/                     # one folder per named API (backend)
        conventions.ts          # preset + overrides for this backend
        openapi.json            # spec snapshot, when available
      legacy/
        conventions.ts
    registry/                   # project widgets, cells, slots, validators, transforms, data sources, actions
    templates/
      crud-list.template.ts
      settings-form.template.ts
  messages/
    en.json  fa.json            # app-level catalogs; generated keys land here
```

The entity model file is a single object holding only the entity's schema (the read shape). Everything about an endpoint (method, path, the write shape of its request body, `toForm` / `toWrite`, validation error statuses) is the feature's api definition, so the model stays free of API details. A form references both.

A table is a feature too (`features/list-users/` with `api/list-users.api.gen.ts`, `model/list-users.table.ts`, `ui/list-users-table.tsx`). What a table offers is a list of named **table features** (toolbar items such as search, filters, view menu, refresh and export; pagination or virtual scrolling; column resize, reorder and pin; row selection and bulk actions), chosen per table at generation time and extensible through a registry, like field widgets. Filters and searches sit on the toolbar, not inside header cells.

Features import entities, never the reverse. The feature and entity folders are path templates in `ftg.config.ts`, so a project with a different layout points them elsewhere. A table will live in its own feature the same way (`features/list-users/model/list-users.table.ts`).

### Do

- Keep `@ftg/*` free of any company name, token value or brand decision.
- Keep the reference Next.js and Vite apps green in CI; they are the compatibility proof.

### Don't

- Publish `@ftg/*` into company registries or bundle it into `@acme/ui`.
- Add a dependency from `@acme/ui` on `@ftg/*`; the arrow only points one way.

## Model, View, Behavior

Every form and table is three separate parts, so regenerating one never destroys another and templates can be reused across models.

| Part         | Answers                                                                                      | Source                                         |
| ------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **Model**    | What data exists: fields, types, required, enums, formats, nullability, validation           | Generated from the API, then overridden by hand |
| **View**     | How it looks: widgets, labels, order, sections, grid spans, columns, density                  | Generated default, edited or set by a template |
| **Behavior** | How it acts: conditional rules, dependent fields, data sources, submit, row and bulk actions | Hand-written or set by a template, by name     |

A **template** is a parameterized View + Behavior applied to any Model that fits its parameters.

Schemas are TypeScript, authored with `defineModel`, `defineForm`, `defineTable` and `defineTemplate` for type inference, but **serializable**: plain data only. Functions are never inlined; they are registered by name and referenced (`dataSource: "countries"`, `action: "user.deactivate"`). This is what lets the CLI validate, diff and generate schemas, and lets AI edit them safely.

```ts
// illustrative shape, not final API
export const userForm = defineForm({
  model: userModel,
  layout: { columns: 2 },
  sections: [
    { title: { key: "user.section.profile", default: "Profile" },
      fields: ["firstName", "lastName", { name: "email", span: 2 }] },
    { title: { key: "user.section.address", default: "Address" },
      fields: ["country", { name: "city", dataSource: "citiesByCountry", dependsOn: ["country"] }] },
  ],
  rules: [
    { field: "companyName", visibleWhen: { field: "type", op: "eq", value: "business" } },
  ],
  submit: { mutation: "user.create" },
});
```

### Read and write shapes

What the API returns is rarely what it accepts. An edit form loads `{ country: { id, name } }` from the GET response but must submit `countryId`; money may travel in minor units; an emptied input may need to become `null`, not `""`.

The Model therefore has three shapes and two named transforms:

| Shape    | Used by                                         | Source                                           |
| -------- | ----------------------------------------------- | ------------------------------------------------ |
| **Read** | Tables, details views, edit prefill             | Response schema (OpenAPI) or sample response     |
| **Form** | Form state and validation while editing         | Derived from read + write; usually equals write  |
| **Write**| Request body of create and update mutations     | Request body schema (OpenAPI) or sample payload  |

- `toForm` maps read → form (prefill); `toWrite` maps form → write (submit). Common cases are built-in, declarative transforms: pick a nested ID (`country.id → countryId`), minor ↔ major money units, empty string → `null`, date serialization. Anything else is a named function in the transforms registry.
- The generator emits read and write shapes from the spec and proposes transforms for fields it can match by name (`country` ↔ `countryId`); unmatched fields are reported, not guessed.
- Inline table editing uses the same transforms, row by row.

### Dates and times

- `date` (a calendar day, no time) and `datetime` (an instant) are separate Model types.
- A `date` is never converted between timezones; it travels as `YYYY-MM-DD` and displays as-is. This avoids the classic "saved the 5th, shows the 4th" bug.
- A `datetime` travels in UTC (ISO 8601) and displays in the timezone set in provider config (default: the browser's).
- The calendar system (Gregorian, Persian/Jalali) is a display and input concern from locale settings; the wire format is always ISO.

### Do

- Make the Model the only source of validation; form, inline editing and API client all use it.
- Keep each part in its own file per resource.
- Keep read and write shapes explicit, even when they are identical today.

### Don't

- Put labels or layout into the Model.
- Inline functions or JSX in a schema; register them and reference by name.
- Submit the read shape back to the API "because it mostly works".
- Store a calendar day as a `datetime`.

## UI contract and styling

Each company UI kit has a different package name, so `@ftg/*` cannot import or peer-depend on it. Instead `data-core` defines a typed **UI contract**: the primitives the engines need (Input, Textarea, Select, Combobox, Checkbox, RadioGroup, Switch, DatePicker, Button, Popover, Dialog, Sheet, Tabs, Table parts, Badge, Skeleton, Tooltip, ...). Because every company kit is the same core code, all of them satisfy it.

The project injects its kit once through a generated file that picks only the needed components, so the rest of the kit stays tree-shaken:

```ts
// src/ftg/ftg.ui.ts — generated by `ftg init`, illustrative
import { Input, Select, Button, /* ... */ } from "@acme/ui";
import type { FtgUiContract } from "@ftg/data-core";

export const ui = { Input, Select, Button, /* ... */ } satisfies FtgUiContract;
```

- A missing primitive or incompatible props fail type-checking, not production.
- Version check: the UI kit records its core version in package metadata (theme system); the provider compares it with the core range `@ftg/*` supports and logs a dev-only error on mismatch.
- The contract is versioned. Adding an **optional** primitive is minor; adding a **required** one is major for `@ftg/*`.

### Styling

The engines use Tailwind token utilities only (`gap-4`, `bg-card`, `text-muted-foreground`), and each package ships a `styles.css` with an `@source "./dist"` line, exactly like the UI kit:

```css
@import "tailwindcss";
@import "@acme/ui/styles.css";
@import "@ftg/form/styles.css";
@import "@ftg/table/styles.css";
```

Order matters: the UI kit's `@theme inline` defines the token utilities the `@ftg` classes rely on.

### Do

- Keep the contract small and limited to primitives; every addition is a compatibility cost.
- Apply the same lint rules as `packages/ui`: no arbitrary values, no primitive tokens, logical properties only.

### Don't

- Import `@acme/ui`, `@core/ui` internals or any company package from `@ftg/*`.
- Inject the whole UI kit namespace (`import * as ui`); it defeats tree-shaking.

## Registries

All extensibility goes through named registries in `data-core`. The packages register built-ins; projects add their own in `src/ftg/registry/` and the provider merges them.

| Registry       | Holds                                                         | Built-ins                                                                                  |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Field widgets  | Input components for forms and inline editors                 | text, number, money, email, phone, password, textarea, select, multiselect, combobox (async), radio, checkbox group, switch, date, date range, datetime, file, repeater |
| Cell types     | Read renderers for tables and details views                   | text, number, money, date, enum badge, boolean, avatar + text, link, tags, actions         |
| Formatters     | Value → display string, through `Intl`                        | number, money, percent, date, relative time, file size                                     |
| Validators     | Extra Zod refinements by name                                 | phone, IBAN-style checksum hooks, file type/size                                           |
| Transforms     | Read → form and form → write mappings by name                 | nested ID pick, money units, empty → null, date serialization                              |
| Data sources   | Async option loaders and lookups                              | none (project-defined)                                                                     |
| Actions        | Row, bulk and submit actions (mutations, navigation, dialogs) | none (project-defined)                                                                     |
| Slots          | Custom components placed inside a schema form or table       | none (project-defined), see Escape hatches                                                 |

### Do

- Build project widgets only from the injected UI contract, tokens, `cn()` and `*Variants`, like any UI kit extension.
- Give every registered item a typed signature so schemas referencing it are type-checked.

### Don't

- Override a built-in widget globally to change behavior for one screen; register a new name.
- Fetch data inside widgets or cells; use a data source.

## Escape hatches

Schema-driven systems fail when the first unusual screen forces developers out of them entirely. Escaping is therefore a documented, normal path at three levels, and each level keeps the Model, validation, transforms, i18n and conventions.

| Level                   | When                                                         | How                                                                                                   |
| ----------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **1. Custom widget or cell** | One field or column needs a different input or display   | Register a widget or cell type; reference it by name in the schema                                   |
| **2. Slot**             | A section, field group, toolbar area or row expansion needs custom UI | Register a slot component; place it in the View by name (`{ slot: "user.creditSummary" }`). It receives typed form or row context |
| **3. Headless**         | The whole layout is unusual                                  | Write the JSX by hand with the engine hooks (`useFtgForm`, `useFtgTable`) and render `<FtgField name="email" />` where needed; the schema keeps only Model and Behavior |

Choose the lowest level that works. A screen at level 3 is still inside the system: it validates through the Model, submits through conventions, is translated, and stays covered by `ftg validate` for the parts that are data.

### Do

- Document all three levels with examples in Storybook from the first release.
- Give slots typed context (form values, field state, row, permissions later), not the raw engine internals.
- When the same slot appears in several projects' requests, consider promoting the pattern into an engine feature.

### Don't

- Fork engine components to get one custom layout.
- Use a slot to bypass Model validation or the conventions adapter.

## Form engine

Built on react-hook-form with the Model's Zod schema as resolver.

| Area              | Scope                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Layout            | Sections, responsive grid with per-field span, tabs, multi-step wizard with per-step validation       |
| Rules             | `visibleWhen`, `disabledWhen`, `requiredWhen` as declarative conditions (`eq`, `neq`, `in`, `empty`, `gt`, `lt`, `and`, `or`) |
| Dependent fields  | `dependsOn` resets and reloads a field when its sources change                                        |
| Arrays            | Repeater for arrays of objects: add, remove, reorder, min/max                                         |
| Modes             | Create, edit (prefill from the read shape through `toForm`), read-only details view from the same schema |
| Submission        | `toWrite`, then a named mutation through the conventions adapter; React Query invalidation by query key |
| Server errors     | The conventions adapter maps the API's validation error shape onto fields and a form-level summary  |
| Conflicts         | When the API rejects a stale version (conventions: version field or ETag → 409), show "reload or overwrite" |
| File uploads      | Strategy from the upload convention (multipart with the form, or upload first and submit the returned ID); progress, cancel, retry |
| Input normalization | Persian/Arabic digits and characters normalized before validation (see i18n)                       |
| Accessibility     | Labels and descriptions linked, errors announced, focus moves to the first error on submit           |
| Unsaved changes   | Optional leave-page guard through the router adapter                                                  |
| Performance       | Field-level subscriptions so 100+ field forms re-render only what changed; virtualized options in large comboboxes |

### Do

- Keep the rule language declarative and small; anything more becomes a named registry function.
- Generate the read-only details view from the form schema instead of writing a second one.

### Don't

- Build a Turing-complete rule language.
- Validate in widgets; validation lives only in the Model.

## Table engine

Built on TanStack Table, with TanStack Virtual for large row counts. The row model supports grouping, tree data and editing from the first version, because retrofitting them onto a flat-row engine is costly.

### Modes

| Mode   | Data                                     | Sorting, filtering, pagination           | Grouping                        | Tree                              |
| ------ | ---------------------------------------- | ---------------------------------------- | ------------------------------- | --------------------------------- |
| Client | All rows loaded once                     | In the browser                           | Client grouping                 | Nested children in the data       |
| Server | Page by page through the conventions     | Encoded into the request by conventions  | Server only, when conventions support it | Nested, or lazy when conventions support it |

The mode is declared per table; there is no automatic switch.

### State

- Sorting, filters, pagination, grouping and expanded rows sync to the URL through nuqs (adapters for Next.js App Router, React Router, TanStack Router), so views are shareable and the back button works.
- Column visibility, order, size and density persist per table ID in local storage, wrapped in try/catch.

### Columns and filters

- Columns default from the Model; filters derive from field types: enum → select, date → range, number → range, boolean → toggle, text → search.
- Aggregates per column (sum, count, avg, min, max) for grouped rows and footers.

### Inline editing (per row)

- A row enters edit mode, cells render the same field widgets as the form, validation comes from the Model, and the row is saved or cancelled as one mutation.
- Optimistic update through React Query with rollback on error; server validation errors appear on the cells.
- Editability per column and per row through the same declarative rules as `disabledWhen`.
- Rows go through the same `toForm` / `toWrite` transforms as the form.
- Stale edits (version field or ETag rejected with 409) show "reload row or overwrite" on that row.
- Edit state is isolated per row ID, so batch editing can later be built as a collection of row drafts.
- Keyboard: arrow keys move between cells, Enter starts editing, Escape cancels, Tab moves to the next editable cell.

### Bulk actions

- Row selection (page, all matching, inside groups and trees) plus named bulk actions: delete, change status, export.
- A bulk action may open a small form (for example "set status for 12 rows") built with the form engine and submitted as one mutation. This covers most "edit many rows" needs before batch editing exists.

### Grouping and tree data

- Client grouping only in client mode. Grouping one server page is misleading (totals of 20 rows), so it is not allowed.
- Server grouping requires conventions support; without it the column is simply not groupable.
- Tree data: nested children in the response, or lazy children fetched by parent ID on expand (conventions support required). With server pagination, only root rows are paginated.
- Selecting a parent selects its loaded children; the rule is documented and tested.

**Built in ftg 0.4.0** (table stage 2): client grouping by one column with counts and aggregates per group, tree rows from nested children or a parent field (in the browser), aggregates per column in a totals row, and expandable row details. The group column is in the URL. Since 0.13.0: lazy children, grouping by several columns, and which groups, parents and details are open kept in the URL. Not built yet: grouping worked out by the server.

### Export

- **Client mode:** export the filtered, sorted rows in the browser (CSV, and XLSX loaded on demand).
- **Server mode:** export through an export convention (the backend generates the file for the current filters). Without it, the only option offered is "export current page", and it is labeled as such.
- Exports use the formatters and translated column headers; the selected columns and order follow the current view.
- Cells starting with `=`, `+`, `-` or `@` are escaped to prevent spreadsheet formula injection.

### Responsive layout

- Each column has a priority; below a breakpoint, low-priority columns move into an expandable row detail.
- Below a smaller breakpoint the table switches to a card layout: title, subtitle, status and actions from declared columns.
- Both are part of the View, so templates set them once for every screen that uses them.

### Out of scope: batch editing

Editing many cells across many rows and saving them together is a separate design: unsaved changes across pages, sort and filter; a review screen; partial failure; a batch endpoint convention; conflicts with server changes. It is tracked as an open item.

### Do

- Test the interactions together: virtualization with grouped and expanded rows, selection in groups and trees, editing while grouped.
- Share formatters with forms and details views, so a value looks identical everywhere.
- Check every table at phone width in Storybook.

### Don't

- Mix client sorting, grouping or filtering with server pagination.
- Allow inline editing on a table without a Model.
- Present "export current page" as a full export.
- Render raw HTML in cells, or `javascript:` URLs in link cells.

## Data layer: React Query and API conventions

Every backend encodes pagination, sorting and filters differently and wraps responses differently. The engines never assume one style; a **conventions** file describes it as data.

### Named APIs

A project often talks to more than one backend (microservices, legacy and new). `ftg.config.ts` declares **named APIs**, each with its own conventions, fetcher (base URL, auth, headers) and optional spec. Each resource names the API it belongs to; a project with one backend declares a single API and never thinks about it again.

### Conventions

| Convention        | Describes                                                                        | v1 presets |
| ----------------- | -------------------------------------------------------------------------------- | ---------- |
| Pagination        | page/size, offset/limit or cursor; parameter names; where total and next cursor are | Yes        |
| Sorting           | Parameter shape (`sort=name,asc`, `orderBy`/`dir`, multi-sort)                   | Yes        |
| Filtering         | Parameter shape per operator (`status=a&status=b`, `status__in=a,b`, ...)        | Yes        |
| Response envelope | Where the rows are (`data`, `content`, `results`, bare array)                    | Yes        |
| Validation errors | Error response → field errors + form error                                       | Yes        |
| Uploads           | Multipart with the form, or upload first to an endpoint and submit the returned ID | Yes        |
| Concurrency       | Version field or ETag / `If-Match`; how a conflict (409/412) is reported          | Yes        |
| Server export     | Export endpoint and parameters for the current filters                           | Later      |
| Server grouping   | Group-by parameter, group counts, aggregates                                     | Later      |
| Lazy tree         | Children by parent ID                                                            | Later      |

v1 presets: Spring Pageable, Django REST Framework, JSON:API, generic cursor. Each API picks a preset and overrides only what differs; `/setup-backend` can write the file from a few example requests and responses.

React Query:

- Peer dependency; the project owns the `QueryClient`.
- Query keys follow one convention: `[api, resource, operation, params]`. A mutation invalidates its resource's lists automatically.
- The HTTP call goes through the API's project-provided fetcher, so auth, base URL and headers stay in the project.

### Do

- Validate every API's conventions in `ftg doctor` and test them against recorded responses.
- Keep request and response mapping out of individual schemas.

### Don't

- Create a `QueryClient` or hardcode a fetch library inside `@ftg/*`.
- Fall back silently from server to client behavior when a convention is missing.
- Share one conventions file between backends that only look alike.

## i18n

`@ftg/*` is library-agnostic. It ships a default translator and lets the project replace it.

**Two kinds of strings**

- **Engine strings** owned by the packages: "Required", "No results", "Rows per page", "{count, plural, one {# row} other {# rows}} selected". Namespaced under `ftg.`.
- **Schema strings** owned by the project: labels, placeholders, help text, section titles. Stored as `{ key, default }`, so screens are readable before translations exist.

**Default `t`**

- Built-in ICU-style catalogs for engine strings in English and Persian.
- Handles `{param}` interpolation, plurals through `Intl.PluralRules`, and numbers, dates and money through `Intl` with the provider's locale.
- Works with zero setup.

**Overriding**

- The provider takes a translate adapter in **hook form**, because next-intl and react-i18next expose `t` from hooks.
- Lookup order: project translation → `ftg` built-in message → schema default message → key. Projects never have to copy every `ftg.*` key.
- Single engine keys can be overridden without replacing `t`.
- Catalogs are exported as JSON (`@ftg/data-core/messages/en.json`, `fa.json`) for projects that want them in their translation workflow.

**Recommended for projects:** next-intl in Next.js, use-intl in Vite. Same API, same ICU message files, and `t.has()` for the fallback. Example adapters for next-intl, react-i18next and react-intl live in the docs, not as dependencies.

Locale and direction come from the provider; RTL follows `dir` on `<html>` as in the theme system. Zod validation messages go through the same `t`.

### Locale input and calendars

Users type in their own script, so input is normalized in `data-core` before validation, search and submission:

| Input                                   | Normalized to                    | Applies to                          |
| --------------------------------------- | -------------------------------- | ----------------------------------- |
| Persian digits `۰–۹`, Arabic digits `٠–٩` | ASCII `0–9`                      | Number, money, phone, ID fields; numeric filters |
| Arabic `ي`, `ك`                         | Persian `ی`, `ک`                 | Text fields, search and text filters |
| Locale decimal and group separators (`٫`, `٬`) | `.` and none                | Number and money fields              |
| Zero-width non-joiner variations        | Kept in text, ignored in search matching | Text search                     |

- Display stays in the user's locale: digits, separators and calendar come from `Intl` with the provider's locale.
- The calendar system (Gregorian or Persian/Jalali) is set per locale and used by date widgets, date cells and date filters; values on the wire stay ISO (see Dates and times).
- Jalali date input depends on the UI kit's DatePicker supporting a Persian calendar; this is a requirement on the theme system's component list.

### Do

- Have the CLI write every generated label into the project's message catalog as key + default.
- Use parameterized messages; word order differs between languages.
- Normalize once, in `data-core`, before anything else sees the value.

### Don't

- Bundle or import an i18n library in `@ftg/*`.
- Concatenate translated fragments in code (`"Page " + n`).
- Send Persian digits to the API or validate numbers before normalization.

## Templates

Templates are project-level: they live in the project repo, are versioned in git and managed by the CLI. `@ftg/*` ships engines, widgets and generic field presets, never templates.

**Built in ftg 0.15.0.** How they work, with every command and error, is in [templates.md](templates.md). Two things differ from the outline below: a template file keeps every version still in use, so a screen pinned to an old one keeps drawing it until `ftg template upgrade` moves it; and a preset is a typed constant spread into a view, with no command of its own.

| Kind         | Size                      | Example                                                                     |
| ------------ | ------------------------- | --------------------------------------------------------------------------- |
| **Preset**   | One field or column       | Phone with country code, address group, status column, money column         |
| **Template** | A whole form or table     | "CRUD list with filters, row actions and create drawer", "two-column settings form" |

A template declares **typed parameters** with constraints on the Model it accepts (for example `status` must be an enum field, `title` a string field). A usage stores template name, version, parameter values and explicit overrides; it never copies the template's content.

### Lifecycle

1. Two or more screens share a pattern.
2. `ftg template extract` compares their schemas and proposes the common structure and parameters; `/extract-template` names them and rewrites the usages.
3. Usages pin a template version.
4. `ftg template upgrade` shows the diff per usage before applying a new version.

### Do

- Validate that a Model fits a template's parameters and fail with a fix ("`status` must be an enum; map it with `params.status`").
- Use composition: template + overrides, one level of inheritance at most.

### Don't

- Copy template content into usages.
- Build template chains (A extends B extends C).
- Turn a project template into a package feature by default; if it is truly generic, it becomes an engine feature or widget.

## Generation from API

The same philosophy as the token pipeline: deterministic code transforms, AI only makes judgment calls, and everything passes `validate`.

**Pipeline:** input → normalize to IR → Model read and write shapes + proposed transforms (`*.gen`) → default View (`*.gen`) → optional template → validate → write files and message keys.

### Inputs

| Input                         | Reliability | Notes                                                                      |
| ----------------------------- | ----------- | -------------------------------------------------------------------------- |
| OpenAPI / Swagger operation   | High        | Required, enums, formats, nullability known; read shape from the response, write shape from the request body |
| JSON Schema                   | High        |                                                                            |
| Sample payload and response   | Low         | Payload → write shape, response → read shape. Optional vs required, enums and nullability unknown; fields marked low-confidence |

Both OpenAPI and samples are supported, per named API (`--api core`). Low-confidence fields are listed by `ftg doctor` until a person or skill confirms them; when a spec arrives, `generate` re-runs and the markers go away. Read and write fields that cannot be paired by name are reported for a transform to be written, never guessed.

### Widget rules (deterministic, overridable per project)

| Model field                         | Form widget                | Table cell / filter          |
| ----------------------------------- | -------------------------- | ---------------------------- |
| `format: email`                     | email                      | text / search                |
| enum, ≤ 5 values                    | radio                      | badge / select               |
| enum, > 5 values                    | select                     | badge / select               |
| `date`                              | date (no timezone)         | date / range                 |
| `date-time`                         | datetime (UTC on the wire) | datetime / range             |
| `format: binary`, upload hint       | file (upload convention)   | link / none                  |
| boolean                             | switch                     | boolean / toggle             |
| number with money hint              | money                      | money / range                |
| array of objects                    | repeater                   | hidden, or nested tree        |
| `id`, `createdAt`, `updatedAt`      | hidden (readonly in edit)  | shown                        |

### Generation gap

- `*.gen.ts` files are always fully regenerable and never edited.
- Hand changes live in sibling files (`user.model.ts`, `user.form.ts`) that override the generated ones.
- `user.source.json` records the API name, spec location, operation IDs (read and write), spec hash and per-field confidence.

### Drift

`ftg api diff` compares the current spec to the recorded hash and reports added, removed and changed fields ("`status` gained `archived`"). CI fails when a schema references a field the API no longer has.

### Do

- Prefer OpenAPI; treat samples as a temporary fallback.
- Report removed fields loudly.

### Don't

- Let AI write schemas without passing `ftg validate`.
- Overwrite hand-edited files on regeneration.

## Next.js and Vite

Next.js is the primary target; Vite with React Router or TanStack Router is supported. Only routing is framework-specific, and it goes through nuqs adapters plus a small navigate adapter for row actions.

- Engines are client components; `"use client"` survives through `preserveModules`, same as the UI kit.
- Schemas are plain data and importable from Server Components (for example, to prefetch the first page with React Query).
- The `FtgProvider` sits in the app's client providers file, next to `QueryClientProvider` and `ThemeProvider`.

### Do

- Run both reference apps in CI.
- Keep `react`, `react-dom`, `@tanstack/react-query` and `nuqs` as peer dependencies.

### Don't

- Import from `next/*` in `@ftg/*`.
- Read cookies or headers inside the packages; the project passes locale and config in.

## CLI

`ftg` runs inside consumer projects and is published (unlike the internal `ds`), but follows the same agent rules: `--json` on every command, every input is a flag, exit codes `0` ok / `1` validation failed / `2` config error, `--dry-run` on anything that writes, idempotent commands.

Prompts exist only as a convenience for people: a command may ask for a **missing flag** when stdin is a TTY. It never prompts with `--json`, in CI or without a TTY; it fails with exit code `2` and an error naming the missing flag.

| Command                                                                  | Does                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `ftg init [--ui <pkg>] [--ui-registry <url>] [--preset <name>]`          | Detect or ask for the UI kit, `.npmrc` scopes, config, `ftg.ui.ts`, conventions, folders, message keys, AI skills |
| `ftg create`                                                             | Terminal-only front end: asks for the spec, endpoints and a layout per form, then runs `ftg generate` and prints the equivalent one-line command |
| `ftg form new <resource>` / `ftg table new <resource>`                   | Empty schema scaffolding                                               |
| `ftg generate <form\|table\|model> --api <name> --from <spec> --operation <id>` | Spec → Model read/write shapes + transforms + default View + message keys |
| `ftg generate ... --sample payload.json --response response.json`        | Same, from samples (low-confidence)                                    |
| `ftg api add <name> --preset <name>`                                     | Add a named API with its conventions file                              |
| `ftg mock <resource>`                                                    | Fixtures from the Model and MSW handlers from the spec                 |
| `ftg template extract <schemas...>`                                      | Propose a template and its parameters                                  |
| `ftg template apply / list / upgrade`                                    | Template lifecycle                                                     |
| `ftg validate`                                                           | Schemas, templates, usages, conventions, registry references           |
| `ftg access set / remove / list / sync`                                  | Permissions: per-entity access file (who sees and changes fields, cells, endpoints, actions) and its index. See [ftg-guard-integration.md](ftg-guard-integration.md) |
| `ftg api diff`                                                           | Drift between specs and schemas                                        |
| `ftg doctor`                                                             | Low-confidence fields, unpaired read/write fields, unused templates, missing keys, version mismatch, outdated skills |
| `ftg migrate`                                                            | Upgrade schemas to a new schema format version                         |
| `ftg preview <schema>`                                                   | Render a schema with generated fixtures and mocked API in an isolated page |

Errors name the fix:

```json
{ "ok": false, "errors": [
  { "code": "TEMPLATE_PARAM_TYPE", "file": "src/ftg/resources/order/order.table.ts",
    "param": "status", "expected": "enum", "got": "string",
    "fix": "Add enum values for 'status' in order.model.ts or map params.status to an enum field" }
]}
```

Stack: TypeScript, `citty` or `commander`, `zod`, same as `ds`.

### Project setup: `ftg init`

Setup happens in `ftg init`, never during package installation. Install scripts are unreliable for this: pnpm v10 does not run dependency install scripts unless allowed, npm hides their output, CI and agents cannot answer prompts, and they re-run on every install.

**Bootstrap.** `@ftg/*` lives on the shared registry, so a fresh project cannot resolve `@ftg/cli` yet. The first run passes the `@ftg` scope registry inline (through `pnpm dlx` with a scope-registry config flag, or `pnpm create ftg` once a `create-ftg` package exists). After that, `.npmrc` holds the scope and plain `pnpm ftg` works.

**Steps**

1. **Detect the UI kit.** Scan the project's dependencies for a package whose metadata carries the theme system's core version marker. Exactly one match → use it, no question asked.
2. **Ask only if needed.** None or several matches → ask for the UI kit package name and its registry URL (TTY only), or read `--ui` and `--ui-registry`.
3. **Configure registries.** Write scope lines to `.npmrc` for `@ftg` (shared registry) and the company scope (company registry). Auth uses environment variables (`${NPM_TOKEN}`-style references), never literal tokens.
4. **Install** the UI kit if it is missing, plus the peer dependencies (`@tanstack/react-query`, `nuqs`).
5. **Generate `ftg.ui.ts`** from the UI contract and type-check it against the kit. A missing primitive or an unsupported core version fails here with a fix.
6. **Scaffold** `ftg.config.ts` with one named API, its `apis/<name>/conventions.ts` (from `--preset`), the folder layout, `ftg.*` message keys in the project catalogs, the AI skills and the `CLAUDE.md` command list.
7. **Print a summary** of the files written and the CSS imports and provider wiring the app still needs (`styles.css` order, `FtgProvider` placement).

Re-running `ftg init` is safe: it only fills in what is missing and reports what already exists, and it updates the installed AI skills to the version matching `@ftg/cli`. `--dry-run` shows every change first.

### Do

- Make `ftg validate` the single gate for anything a human, AI or generator wrote.
- Build incrementally: `init`, `generate` (OpenAPI) and `validate` first.
- Detect before asking; every question has a flag equivalent.
- Commit the `.npmrc` scope lines; keep registry tokens in environment variables.

### Don't

- Call an LLM or MCP from the CLI; that is the skills' job.
- Add multi-step interactive wizards with logic of their own; a wizard is a skill that calls the CLI. The one exception is `ftg create`, which holds no generation logic: it only collects answers for `ftg generate`, needs a TTY, and fails with exit code `2` naming the flag-based command otherwise.
- Prompt or write files from `postinstall` or any install script.
- Store registry tokens in `.npmrc` values, `ftg.config.ts` or any committed file.

## AI skills

`ftg init` installs the skills into the project and lists the commands in its `CLAUDE.md`.

| Skill              | Flow                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `/form-from-api`   | Read spec or samples → `ftg generate` → labels, sections, message keys → `ftg validate` → `ftg preview` |
| `/table-from-api`  | Same, plus filters, actions, mode choice and a conventions fit check                                  |
| `/extract-template`| Find similar schemas → `ftg template extract` → name parameters → rewrite usages → `ftg validate`     |
| `/api-sync`        | `ftg api diff` → regenerate → report breaking changes → PR                                            |
| `/setup-backend`   | Example requests and responses → `ftg api add` → conventions file (preset + overrides) → contract test |
| `/migrate-form`    | Existing handwritten JSX form or table → Model + View (+ slots for what does not fit) → `ftg validate` → side-by-side preview |

`/migrate-form` makes adoption gradual: existing projects move screen by screen instead of rewriting.

**Keeping skills current:** skills carry the `@ftg/cli` version they were written for. Re-running `ftg init` updates them, and `ftg doctor` warns when they are older than the installed CLI.

**Evals:** each skill has a small eval set in the monorepo (spec in → expected files, validated output, no edits to `*.gen.ts`), run in CI when a skill or the CLI changes.

### Do

- End every skill with `ftg validate` and a preview.
- Ask the developer about low-confidence fields and unpaired read/write fields instead of guessing.
- Version skills with the CLI.

### Don't

- Edit `*.gen.ts` files or engine code from a skill.
- Put repeatable logic in a skill; it belongs in the CLI.
- Ship a skill change without its evals passing.

## Storybook and testing

| Layer                  | Tool                                                                    | Runs on                 |
| ---------------------- | ----------------------------------------------------------------------- | ----------------------- |
| Engine behavior        | Vitest + Testing Library                                                | Every PR                |
| Schema validation      | `ftg validate --json` on fixtures and reference apps                    | Every PR                |
| Generator determinism  | Snapshot: same spec in, same files out                                  | Every PR                |
| Schema playground      | Storybook stories for widgets, layouts and table features, per company × mode × direction | Every PR, theme PRs |
| Table interactions     | Storybook interaction tests: editing, grouping, tree, selection, virtualization | Every PR          |
| Conventions            | Contract tests against recorded responses per preset                    | Every PR                |
| Transforms and locale  | Read ↔ write round trips; Persian digit/character normalization; date vs datetime across timezones | Every PR |
| Accessibility          | Storybook a11y addon; keyboard navigation for tables and wizard         | Every PR                |
| Responsive             | Tables and forms at phone width, per company theme                      | Every PR                |
| Frameworks             | Next.js and Vite reference apps build and run e2e                       | Every PR                |
| Skills                 | Eval sets per AI skill                                                  | Skill or CLI changes    |
| Bundle size            | `size-limit` budgets per package; XLSX export and grouping loaded on demand | Every PR            |

### Testing in projects: `@ftg/testing`

- **Fixtures** generated from the Model (realistic values per type, locale-aware), used by `ftg preview`, Storybook and tests.
- **MSW handlers** generated from the spec and the API's conventions, so previews and tests run without a backend.
- **Helpers:** fill a schema form by field name, submit and assert the write payload; assert table rows, sorting and filters through the conventions.

## Security

Schemas run in the browser, so they shape the UI, never access control.

- Hidden, disabled or read-only fields are a UX choice; the server must validate and authorize every write. The docs state this on every page about rules and (later) permissions.
- Cells never render raw HTML; text is always escaped.
- Link cells and actions allow only `http`, `https`, `mailto`, `tel` and relative URLs; `javascript:` and `data:` are blocked.
- Exports escape cells starting with `=`, `+`, `-` or `@` (formula injection).
- File widgets check type and size client-side for UX only; the upload endpoint enforces the real limits.
- Nothing in `@ftg/*` stores tokens or reads cookies; auth lives in each API's project-provided fetcher.

### Do

- Treat every value from the API as untrusted text in cells and widgets.
- Keep URL allow-listing in `data-core`, shared by cells, actions and exports.

### Don't

- Use rules or hidden fields as authorization.
- Add an "allow HTML" option to cells.

## Rollout phases

Each phase ships something usable in a real project and is released before the next starts.

| Phase    | Delivers                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **v0.1** | UI contract, `data-core` (Model with read/write shapes, dates, normalization, i18n), form engine, escape hatches, OpenAPI generation, `init` / `generate` / `validate`, one conventions preset |
| **v0.2** | Table engine in server and client modes, filters, URL state, per-row inline editing, bulk actions, all v1 conventions presets, named APIs, uploads and concurrency conventions, sample-based generation |
| **v0.3** | Templates (`extract`, `apply`, `upgrade`), `@ftg/testing`, `ftg mock` and `ftg preview`, `/migrate-form`, skill evals               |
| **v0.4** | Grouping, tree data, export, responsive tables, keyboard grid navigation                                                              |
| **v1.0** | Stable schema format and UI contract; API Extractor and breaking-change gates enforced                                                |
| Later    | Batch editing, server grouping / lazy tree / server export presets, permissions, saved views, autosave and drafts, advanced filter builder |

### Do

- Use a real project as the pilot from v0.1; let its screens decide the order inside a phase.
- Keep the schema format at `0.x` until v1.0, with `ftg migrate` covering every change.

### Don't

- Start grouping, tree or batch editing before the basic table is used in a real project.
- Promise a stable schema format before v1.0.

## Releases and versioning

Changesets publishes `@ftg/*` to the shared registry from CI only. The schema format carries its own version so stored schemas can be migrated.

| Change                                          | Bump                                                          |
| ----------------------------------------------- | ------------------------------------------------------------- |
| New widget, cell type, formatter or option      | Minor                                                         |
| New optional UI contract primitive              | Minor                                                         |
| New required UI contract primitive              | Major                                                         |
| Schema format change                            | Major, with `ftg migrate`                                     |
| New conventions preset or convention field      | Minor                                                         |
| Engine message key added                        | Minor (built-in fallback covers it)                           |
| Engine message key renamed                      | Minor: old key kept as alias, deprecated                      |
| Bug fix                                         | Patch                                                         |
| Peer-dependency major (React, TanStack, nuqs)   | Major                                                         |

API Extractor reports and the Changesets `breaking-approved` gate apply as in the theme system.

## Rules, governance, open items

### Do

- Keep schemas serializable and validate everything through the CLI.
- Generate first, then customize in override files.
- Turn a pattern repeated twice into a template, not a copy.
- Keep `@ftg/*` neutral; all look comes from the injected UI kit.

### Don't

- Fork engine code in a project; a missing feature is a request to the packages.
- Edit generated files.
- Hardcode a backend's conventions, an i18n library or a router in the packages.

### Governance

Changes to `@ftg/*` need core maintainer approval. A project needing a new widget, cell type, convention or engine feature files a request; it is added for everyone or solved in the project registry. Templates are owned by each project and need no central review.

### Open items

- [ ] Finalize the UI contract primitive list from the widget and cell list.
- [ ] Finalize the rule operators and the schema format v1.
- [ ] Design batch editing (drafts across pages, review screen, partial failure, batch endpoint convention, conflicts).
- [ ] Add server grouping and lazy tree loading to the conventions presets.
- [ ] Choose the CLI argument parser (`citty` or `commander`), shared with `ds`.
- [ ] Write example i18n adapters for next-intl, react-i18next and react-intl.
- [ ] Decide whether to publish `create-ftg` for a one-command bootstrap, or document the inline-registry `pnpm dlx` command.
- [x] Permissions: opt-in feature through Guard, designed in [ftg-guard-integration.md](ftg-guard-integration.md).
- [ ] Theme system: confirm the UI kit's DatePicker supports the Persian (Jalali) calendar.
- [ ] Define the built-in declarative transforms list and the fixture generator's value rules.
- [ ] Pick the pilot project for v0.1.
- [ ] Later features to design when needed: saved table views, autosave and drafts, advanced filter builder.
- [x] Read and write shapes with named transforms.
- [x] Escape hatches: custom widget or cell, slot, headless.
- [x] Named APIs per project, each with its own conventions.
- [x] Persian input normalization, calendar per locale.
- [x] `date` vs `datetime` separation, UTC on the wire.
- [x] Upload and concurrency conventions.
- [x] Setup: `ftg init` detects or asks for the UI kit; nothing runs at install time.
- [x] Packaging: separate `@ftg/*` packages, UI kit injected through a typed contract.
- [x] Styling: Tailwind token utilities + `@source`.
- [x] Registry: one shared registry.
- [x] Templates: project-level only.
- [x] Inline editing: per row; batch editing is a separate design.
- [x] Conventions presets v1: pagination, sort, filter.
