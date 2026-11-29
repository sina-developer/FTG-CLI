# Templates

A template is one arrangement written once and used by many forms or many tables. Change the template and every screen that uses it follows.

This document is the whole of it: what a template is, how to write one, how a screen uses it, how the two change over time, the commands, and every error with its fix.

- [When to use one](#when-to-use-one)
- [The idea in one minute](#the-idea-in-one-minute)
- [A template file](#a-template-file)
- [A form that uses a template](#a-form-that-uses-a-template)
- [A table that uses a template](#a-table-that-uses-a-template)
- [Parameters](#parameters)
- [Places: where fields and columns go](#places-where-fields-and-columns-go)
- [`{ param }` as a value](#-param--as-a-value)
- [Overrides](#overrides)
- [Versions](#versions)
- [Commands](#commands)
- [What `ftg validate` says](#what-ftg-validate-says)
- [Presets: one field or one column](#presets-one-field-or-one-column)
- [Rules](#rules)
- [Questions](#questions)
- [Reference](#reference)

## When to use one

Use a template when two or more screens are arranged the same way and should stay that way: every list page has the same tools, the same row actions and the same page size; every "settings" form has its name first, then a tab of details.

Do not use one for a single screen, or for screens that only look alike today by accident. A form or table that is not on a template is a normal file you edit freely, and that is the right default. A screen can leave its template at any time (`ftg template detach`) and loses nothing.

Without a template, the second list page starts as a copy of the first, and the fifth one no longer matches the first. With one, the shared part exists in one file.

## The idea in one minute

A form or a table has two halves.

| Half | What is in it | Where it lives |
| --- | --- | --- |
| **The entity's** | Which fields there are, their labels and choices, the endpoint, the filters, the empty text | The form or table file, as before |
| **The arrangement** | Layout, sections, where the important fields go, rules; for a table the column order, tools, row actions, page size, density | The template |

A template cannot name a field, because it does not know which entity it will be used on. It asks for **parameters** instead: "give me the field that is the title", "give me the field that is the status, if you have one". A screen that uses the template answers: `title: "name"`, `status: "state"`.

```
            template  (crud-list, version 2)
            ┌──────────────────────────────────────┐
            │ asks for: title, status?, editTo?    │
            │ columns:  title | status | the rest  │
            │ tools:    search, filters, paging    │
            │ actions:  edit, delete               │
            └──────────────┬───────────────────────┘
                           │ fromTemplate
   list-posts.table.ts     │              list-customers.table.ts
   ┌──────────────────────┐│┌──────────────────────────┐
   │ version: 2           │││ version: 2               │
   │ title:  "title"      │││ title:  "name"           │
   │ status: "status"     │││ (no status)              │
   │ its own columns      │││ its own columns          │
   └──────────────────────┘│└──────────────────────────┘
                           ▼
              two ordinary tables, arranged alike
```

`fromTemplate` works a usage out into an ordinary `FormDef` or `TableDef` when the file is loaded. The engines, `ftg validate`, the preview, permissions and the generated tests see a normal schema and need to know nothing about templates.

Everything is plain data, like every other ftg schema: no functions, no components.

## A template file

Templates live in the project, in `src/ftg/templates/<name>.template.ts` (under the `root` of `ftg.config.ts`). `ftg init` creates the folder. They are the project's own: ftg ships none.

```ts
// src/ftg/templates/crud-list.template.ts
import { defineTemplate } from "ftg";

export const crudListTemplate = defineTemplate({
  format: 1,
  kind: "table",                       // "form" or "table"
  name: "crud-list",                   // kebab-case, unique in the project
  description: "A list page: search, filters, paging, edit and delete.",
  versions: {
    1: {
      params: {
        title:  { kind: "field", type: "string", description: "what a person calls the record" },
        status: { kind: "field", type: "enum", optional: true },
        editTo: { kind: "value", type: "string", optional: true, description: "route of the edit page, with {id}" },
        newTo:  { kind: "value", type: "string", optional: true },
      },
      table: {
        columns: [
          { param: "title", pinned: true, width: 320 },
          { param: "status", cell: "badge", width: 140 },
          { rest: true },
        ],
        features: [
          { name: "search" }, { name: "filters" }, { name: "view" },
          { name: "row-selection" }, { name: "bulk-actions" }, { name: "pagination" },
          { name: "create", options: { to: { param: "newTo" } } },
        ],
        rowActions: [
          { id: "edit", label: { key: "ftg.action.edit", default: "Edit" }, kind: "navigate", to: { param: "editTo" } },
          { id: "delete", label: { key: "ftg.action.delete", default: "Delete" }, kind: "delete", destructive: true, bulk: true },
        ],
        pageSizes: [25, 50, 100],
        pageSize: 25,
        density: "compact",
        defaultSort: { param: "title" },
      },
    },
  },
});
```

A form template has `kind: "form"` and a `form` block in each version:

```ts
// src/ftg/templates/article.template.ts
import { defineTemplate } from "ftg";

export const articleTemplate = defineTemplate({
  format: 1,
  kind: "form",
  name: "article",
  versions: {
    1: {
      params: {
        title:  { kind: "field", type: "string" },
        status: { kind: "field", type: "enum", optional: true },
      },
      form: {
        layout: { type: "tabs", columns: 2 },          // "grid", "tabs" or "wizard"
        sections: [
          { id: "basics", title: { key: "tpl.article.basics", default: "Basics" },
            fields: [{ param: "title", span: 2 }, { param: "status", widget: "segmented" }] },
          { id: "dates", title: { key: "tpl.article.dates", default: "Dates" },
            fields: [{ rest: true, only: { type: ["date", "datetime"] } }] },
          { id: "more", title: { key: "tpl.article.more", default: "Everything else" },
            fields: [{ rest: true }] },
        ],
        rules: [
          { field: { param: "status" }, disabledWhen: { field: { param: "title" }, op: "empty" } },
        ],
      },
    },
  },
});
```

What each kind of template holds, and what it leaves to the screen:

| | The template says | The screen keeps |
| --- | --- | --- |
| **Form** | `layout`, `sections` (ids, titles, which fields go where, settings on them), `rules` | `id`, `model`, `operation`, `fields` (every field with its label, widget, choices, data source), `submit` |
| **Table** | `columns` (order and settings), `features`, `rowActions`, `pageSizes`, `pageSize`, `density`, `defaultSort` | `id`, `model`, `query`, `columns` (every column with its header, cell, choices), `filters`, `empty`, `edit` |

What a template leaves out falls back to a default: a one-column grid for a form; for a table the screen's own column order, no tools, no row actions, page sizes `10, 20, 50, 100`, `20` rows, `comfortable`.

## A form that uses a template

The form file names the template, a version, the parameters, and keeps its own fields:

```ts
// src/features/create-post/model/create-post.form.ts
import { fromTemplate } from "ftg";
import { articleTemplate } from "@/ftg/templates/article.template";
import { postModel } from "@/entities/post/model/post.model";
import { createPostApi } from "../api/create-post.api";

export const createPostForm = fromTemplate(articleTemplate, {
  version: 1,
  id: "post.create",
  model: postModel,
  operation: createPostApi,
  params: { title: "title", status: "status" },
  fields: [
    { name: "title", widget: "text", label: { key: "post.field.title", default: "Title" } },
    { name: "slug", widget: "slug", label: { key: "post.field.slug", default: "Slug" } },
    { name: "status", widget: "radio", label: { key: "post.field.status", default: "Status" },
      choices: [/* … */] },
    { name: "publishedAt", widget: "datetime", label: { key: "post.field.publishedAt", default: "Published at" } },
    // … every other field of the form
  ],
  submit: { label: { key: "post.create.submit", default: "Create post" } },
});
```

`createPostForm` is a `FormDef` like any other. The component beside it (`<CreatePostForm>`), the page, the generated test and the access file do not change.

You rarely write this by hand: `ftg template apply article --feature create-post` rewrites a generated form file into this shape, keeping its imports and fields.

What happens to each field:

1. A field a parameter names goes to that parameter's place and gets the settings written there (`span: 2`, `widget: "segmented"`). The field's own label, choices and data source stay.
2. Every other field goes to the first `rest` place that takes it, in the form's own order.
3. A field no place takes is put at the end of the last section, so **a form never loses a field**. (A template with no open `rest` place gets a `TEMPLATE_NO_REST` warning.)
4. A section that ends up with no fields is not drawn.

## A table that uses a template

```ts
// src/features/list-posts/model/list-posts.table.ts
import { fromTemplate } from "ftg";
import { crudListTemplate } from "@/ftg/templates/crud-list.template";
import { postModel } from "@/entities/post/model/post.model";
import { listPostsApi } from "../api/list-posts.api";

export const listPostsTable = fromTemplate(crudListTemplate, {
  version: 1,
  id: "post.list",
  model: postModel,
  query: listPostsApi,
  params: { title: "title", status: "status", editTo: "/posts/{id}/edit", newTo: "/posts/new" },
  columns: [
    { name: "title", cell: "text", header: { key: "post.field.title", default: "Title" } },
    { name: "status", cell: "badge", header: { key: "post.field.status", default: "Status" }, choices: [/* … */] },
    // … every other column
  ],
  filters: [/* … */],
  empty: { title: { key: "post.list.empty", default: "No posts found" } },
});
```

Columns are dealt out like form fields, with one difference: a column no place takes is kept but **hidden**, at the end. It is still in the view menu, so a short template ("title and status only") hides the rest without throwing them away.

### A table takes only what its API can do

A template is written for many entities, and their APIs differ. So a table drops what its own endpoint cannot support, without it being an error:

| The template has | The table drops it when |
| --- | --- |
| A feature (`grouping`, `tree`, `pivot`, `virtual-scroll`, `create`, …) | The endpoint cannot support it: the same check `ftg generate table --features` makes |
| `row-edit`, `batch-edit` | The table has no `edit` block |
| A row action of `kind: "delete"` | The API has no `DELETE` endpoint for the entity |
| `defaultSort` | The API is paged and does not sort by that column |
| Anything that needs a parameter the table did not give | See [`{ param }` as a value](#-param--as-a-value) |

`ftg template list --json` shows what each screen left out and why (`leftOut`). So "edit and delete everywhere they exist" is one template, not one per entity.

## Parameters

A parameter is a question the template asks every screen that uses it.

| `kind` | The screen answers with | Used for |
| --- | --- | --- |
| `"field"` | The name of one field (form) or column (table) | "The title", "the status" |
| `"fields"` | A list of names | "The amounts", "the columns shown by default" |
| `"value"` | A text, a number or a switch | A route, a number of columns, a page title |

```ts
params: {
  title:   { kind: "field", type: "string", description: "what a person calls the record" },
  status:  { kind: "field", type: "enum", optional: true },
  email:   { kind: "field", type: "string", format: "email", optional: true },
  amounts: { kind: "fields", type: ["number", "integer"], optional: true },
  editTo:  { kind: "value", type: "string", optional: true },
  columns: { kind: "value", type: "number", default: 2, choices: [1, 2, 3] },
}
```

| Key | On | Meaning |
| --- | --- | --- |
| `type` | `field`, `fields` | The field must be of this type, or one of these: `string`, `integer`, `number`, `boolean`, `date`, `datetime`, `enum`, `object`, `array` |
| `format` | `field`, `fields` | The field must have this format (`email`, `uuid`, `uri`, …) |
| `type` | `value` | `"string"`, `"number"` or `"boolean"`. Required |
| `default` | `value` | Used when the screen gives nothing |
| `choices` | `value` | The only values allowed |
| `optional` | all | The screen may leave it out. Everything that needs it is then left out too |
| `description` | all | Shown in errors and when a person is asked |

The type that is checked is the data's, not the widget's: for a form, the field in the request body of its operation; for a table, the model field the column shows (the first step of its `path`). A column with no model field behind it passes any type.

A parameter that does not fit counts as not given, so nothing is drawn from a wrong answer, and the screen gets an error with the fields that would fit:

```
The "article" template needs "status" to be enum; "slug" is string.
Fix: Map params.status to a field that fits: status.
```

Make a parameter `optional` whenever a screen can sensibly lack it. A required parameter makes the template unusable for every entity without such a field.

## Places: where fields and columns go

`sections[].fields` of a form template and `columns` of a table template are lists of **places**. A place is one of two things:

```ts
{ param: "title", span: 2 }                               // the field (or fields) a parameter names
{ rest: true }                                            // every field no parameter named
{ rest: true, only: { type: ["date", "datetime"] } }      // the remaining fields of one kind
```

Every other key of a place is a **setting** put on the fields that land there.

| In a form place | In a table place |
| --- | --- |
| `widget`, `span`, `help`, `placeholder`, `label`, `options`, `dataSource`, `dependsOn` | `cell`, `width`, `align`, `pinned`, `hidden`, `aggregate`, `groupable`, `header`, `path`, `options` |

`only` narrows a `rest` place: `type` (the data type), `widget` (forms) or `cell` (tables), each one name or a list. A field goes to the first `rest` place, in the template's order, whose `only` it passes. Put the narrow places first and one open `{ rest: true }` last.

Three things are checked in the template file itself:

- a parameter is placed once (`TEMPLATE_SLOT_DUPLICATE`);
- only `field` and `fields` parameters are placed (`TEMPLATE_SLOT_NOT_A_FIELD`);
- a second open `{ rest: true }` never gets anything (`TEMPLATE_REST_UNREACHABLE`).

Settings are layered: the screen's own field, then the template's place, then the screen's [overrides](#overrides). Later wins, key by key; `options` are merged one level deep, so a template can add one option to a field that has others.

## `{ param }` as a value

Anywhere a template writes a value, it can write `{ param: "name" }` and the screen's answer goes there: the field's name for a `field` parameter, the list for `fields`, the value for `value`.

```ts
rowActions: [{ id: "edit", kind: "navigate", label: { … }, to: { param: "editTo" } }],
features:   [{ name: "create", options: { to: { param: "newTo" } } }],
layout:     { type: "grid", columns: { param: "columns" } },
rules:      [{ field: { param: "company" }, visibleWhen: { field: { param: "type" }, op: "eq", value: "business" } }],
```

(`{ param: "x" }` with other keys beside it is a place, not a value. `defaultSort` takes `{ param: "title", desc: true }`.)

**The leave-out rule.** When the screen did not give the parameter (it is optional and absent), the thing that needs it is left out: the nearest list entry around it, or else the top-level key.

| The template has | Without the parameter |
| --- | --- |
| `{ id: "edit", …, to: { param: "editTo" } }` in `rowActions` | No Edit action |
| `{ name: "create", options: { to: { param: "newTo" } } }` in `features` | No New button |
| A rule that names `{ param: "status" }` anywhere | No such rule |
| `{ param: "status", widget: "segmented" }` as a place | The place is empty |
| A setting on a place, `help: { param: "hint" }` | The field is placed without that setting |

This one rule is what lets a single template serve entities that have a status and entities that do not.

## Overrides

A screen can change what the template says, for itself only. Overrides win over the template.

```ts
// a form
overrides: {
  layout: { columns: 3 },
  sections: { more: { title: { key: "post.more", default: "The rest of the post" } } },   // by section id
  fields: { status: { widget: "select" }, excerpt: { span: 3 } },                         // by field name
  rules: [{ field: "slug", requiredWhen: { field: "status", op: "eq", value: "published" } }],   // added after the template's
}

// a table
overrides: {
  columns: { title: { width: 400 }, slug: { hidden: false } },      // by column name
  features: { search: false, export: {}, pagination: { sizes: "few" } },   // false: off · object: its options (added when the template has none)
  rowActions: { delete: false, open: { kind: "navigate", to: "/posts/{id}", label: { … } } },   // false: off · part: changed · whole action: added
  pageSizes: [50, 100], pageSize: 50, density: "compact", defaultSort: "-publishedAt",
}
```

Keep overrides few. A screen with many of them is not really on the template: detach it. An override that is needed on most screens belongs in the template.

An override that names a field, column or section that does not exist is a warning (`TEMPLATE_OVERRIDE_UNKNOWN`).

## Versions

A template has numbered versions, and every screen says which one it was written for.

- **A small change** (a wider column, a new tool, a renamed section title): edit the version in place. Every screen on it follows at once. That is the point of a template.
- **A change that could break a screen** (a new required parameter, a different layout, a removed place): copy the newest version to the next number and change the copy. Screens stay on the old one until they are moved, one by one.

```ts
versions: {
  1: { params: { title: { kind: "field" } }, form: { /* … */ } },
  2: {
    changes: "Tabs, and a summary is asked for.",          // shown by ftg template upgrade
    params: { title: { kind: "field" }, summary: { kind: "field", type: "string" } },
    form: { /* … */ },
  },
}
```

```bash
ftg template upgrade article --dry-run       # what would change on each screen; writes nothing
ftg template upgrade article                 # move every screen that fits
ftg template upgrade article --feature create-post --param summary=excerpt
```

For each screen the command prints what a person would notice:

```
✔ create-post  version 1 → 2
    ~ layout: grid, 2 columns → tabs, 2 columns
    ~ section "main" fields: title, slug, excerpt → summary, title, slug
    + field "excerpt" span: 2
```

A screen that cannot answer what the new version asks stays on its version and is reported as `blocked`, with the flag that would unblock it. The others move. `ftg validate` warns about every screen that is behind (`TEMPLATE_OUTDATED`), and `ftg doctor` lists them.

When no screen is on an old version any more, the command says so (`unusedVersions`) and its block can be deleted from the template file. A version a screen still names must stay: removing it is `TEMPLATE_VERSION_UNKNOWN` on that screen.

## Commands

All of them take `--json` and `--cwd`; the ones that write take `--dry-run`. Without a terminal nothing is asked: a missing answer is an error that names the flag.

### `ftg template list`

Every template with its versions and parameters, the screens on it, the version each is on, and how many forms and tables are on no template.

```json
{ "templates": [{ "name": "crud-list", "kind": "table", "file": "src/ftg/templates/crud-list.template.ts",
    "versions": [1, 2], "latest": 2, "params": { "title": { "kind": "field", "type": "string" } },
    "usages": [{ "feature": "list-posts", "version": 1, "outdated": true, "params": { "title": "title" },
                 "overrides": ["columns"], "leftOut": [{ "what": "feature", "name": "grouping", "reason": "…" }] }],
    "unusedVersions": [] }],
  "plain": { "forms": ["create-customer"], "tables": ["list-customers"] } }
```

### `ftg template extract`

Makes a template from screens that already look alike.

```bash
ftg template extract list-posts list-customers --name crud-list
ftg template extract create-post update-post --name post-form --params title,status
```

| Flag | Meaning |
| --- | --- |
| features | Two or more features, all forms or all tables. As words after `extract`, or `--features a,b` |
| `--name` | The template's name, kebab-case. Required |
| `--params` | Fields that become parameters. Default: the fields every screen has under the same name and type |
| `--description` | One line on what it is for |

What it does, without judgment of its own:

- **Shared fields become parameters**, named after the field, with the field's type as the constraint: the fields every screen has under the same name and type, and shows (an `id` hidden on every list is not something to ask a screen for). With `--params`, exactly the fields you name (a field some screens lack becomes `optional`).
- **Fields that are not shared** become one `{ rest: true }` place, where the first of them stood. They all go to that one place, so their order around the shared fields can change; `apply` shows it.
- **Layout, tools, row actions, page sizes** are taken when the screens agree. Where only a text, number or switch differs (the route of an Edit action), it becomes a `value` parameter (`editTo`) and each screen's own value is recorded.
- **A tool or a delete action that some screens lack only because their API cannot do it** is still shared: the template has it, and those screens will not take it (a note says which).
- **Everything else that differs** is taken from the first feature and listed under `notes`.

It writes the template file and **does not touch the screens**. The result has the exact `ftg template apply` command for each one. Read the file first: rename parameters to what they mean (`name` → `title`), make the ones a screen can lack `optional`, then apply.

### `ftg template apply`

Puts a template on one or more screens: each file is rewritten as a usage, keeping its imports and its fields.

```bash
ftg template apply crud-list --feature list-posts,list-customers --param editTo=/posts/{id}/edit
ftg template apply article --feature create-post,create-customer \
  --param create-post:title=title,create-post:status=status,create-customer:title=name
```

Write `--param` once, with every pair in it: a second `--param` replaces the first.

| Flag | Meaning |
| --- | --- |
| name | The template, as the first word after `apply` |
| `--feature` | Feature(s), comma-separated. Required |
| `--param` | `name=value` pairs, comma-separated. `feature:name=value` for one feature only. A list of fields: `amounts=net,tax` |
| `--version` | Default: the newest |

A `field` parameter is filled by itself when the screen has a field of that name that fits. Anything else required must be given: in a terminal you are asked, with the fields that fit as choices; otherwise the command fails with the flag to pass.

Before writing, it shows what changes on each screen (the same list as `upgrade`). If one screen does not fit, **nothing is written** for any of them.

Applying to a screen that is already on the same template changes its parameters or version and keeps its overrides. Applying another template replaces the old one; overrides written for the old template are dropped, with a warning.

### `ftg template upgrade`

See [Versions](#versions). `--to <n>` moves to a version other than the newest; `--feature` limits it; `--param` gives what the new version asks for.

### `ftg template detach`

```bash
ftg template detach --feature update-post
```

The file becomes an ordinary `defineForm` / `defineTable` schema that draws exactly what it drew, and is yours to edit freely. This is the way out, and it is always available.

## What `ftg validate` says

A usage that does not fit never crashes the app: the screen still draws every field, the browser console says what is wrong while developing, and `ftg validate` fails with the fix.

| Code | On | Meaning | Fix |
| --- | --- | --- | --- |
| `TEMPLATE_PARAM_MISSING` | usage | A required parameter is not given | Add it under `params`; the message lists the fields that fit |
| `TEMPLATE_PARAM_TYPE` | usage | The field is of the wrong type or format, or a value is of the wrong kind | Map it to a field that fits (listed), or change the model |
| `TEMPLATE_PARAM_FIELD_UNKNOWN` | usage | `params` names a field the screen does not have | Use one of the screen's fields (listed) |
| `TEMPLATE_PARAM_UNKNOWN` | usage | `params` has a name the template does not ask for | Remove it |
| `TEMPLATE_VERSION_UNKNOWN` | usage | The version is not in the template | Use an existing one, or put the block back |
| `TEMPLATE_KIND` | usage | A form template on a table, or the reverse | Use a template of the right kind |
| `TEMPLATE_OVERRIDE_UNKNOWN` | usage, warning | An override names something that is not there | Remove or rename it |
| `TEMPLATE_OUTDATED` | usage, warning | The template has a newer version | `ftg template upgrade <name> --dry-run`, then without |
| `TEMPLATE_INVALID` | template | Wrong shape: kind, name, versions, a parameter, a place, section ids | As the message says |
| `TEMPLATE_PARAM_UNDEFINED` | template | `{ param: "x" }` is used and not declared | Declare it under `params` or remove the reference |
| `TEMPLATE_PARAM_UNUSED` | template, warning | A parameter is declared and never used | Use it or remove it |
| `TEMPLATE_SLOT_NOT_A_FIELD` | template | A `value` parameter is placed like a field | Make it `kind: "field"` |
| `TEMPLATE_SLOT_DUPLICATE` | template | A parameter is placed twice | Remove one place |
| `TEMPLATE_NO_REST` | template, warning | A form template has no open `rest` place | Add `{ rest: true }` where the other fields belong |
| `TEMPLATE_REST_UNREACHABLE` | template, warning | Two open `rest` places | Give one an `only`, or remove it |
| `TEMPLATE_DUPLICATE` | template | Two templates share a name | Rename one |
| `TEMPLATE_UNUSED` | template, warning | No screen uses it | Apply it, or delete the file |
| `TEMPLATE_UNLOADABLE` | template | The file does not load | Fix the syntax or import |
| `WIDGET_UNKNOWN`, `CELL_UNKNOWN`, `TABLE_FEATURE_UNKNOWN` | template | A place or the tools name something not registered | Use a registered name |

After that, the worked-out form or table goes through every check a hand-written one does (unknown fields, widgets that do not fit their field, rules, data sources, table features, message keys), reported on the usage's file.

## Presets: one field or one column

A template arranges a whole screen. For one field or one column that should look the same everywhere, no machinery is needed: export the settings once and spread them where they are used.

```ts
// src/ftg/templates/presets.ts
import { defineColumnPreset, defineFieldPreset } from "ftg";

export const mobileField = defineFieldPreset({ widget: "phone", options: { country: "IR" } });
export const moneyColumn = defineColumnPreset({ cell: "money", align: "end", width: 140, aggregate: "sum" });
```

```ts
{ name: "mobile", label: { key: "user.field.mobile", default: "Mobile" }, ...mobileField },
{ name: "total", header: { key: "invoice.field.total", default: "Total" }, ...moneyColumn },
```

The result is still plain data, so `ftg validate` checks it like anything else. Presets have no versions and no commands: they are a constant.

## Rules

**Do**

- Extract a template from screens that exist; do not design one for screens that might.
- Name parameters by what they mean (`title`, `status`, `owner`), not by one entity's field (`postTitle`).
- Make a parameter `optional` unless every entity has it.
- End a form template with one open `{ rest: true }`.
- Start a new version for a change that could break a screen, and write `changes` on it.
- Run `ftg validate` after touching a template: it checks every screen on it.

**Don't**

- Don't copy a template's content into a usage. If a screen needs to differ a lot, detach it.
- Don't build a template on a template. There is one level: template, then overrides.
- Don't name a field of one entity inside a template; ask for it as a parameter.
- Don't put functions, components or imports of them in a template. Like every schema, it is plain data.
- Don't delete a version a screen is still on.
- Don't use a template to hide a field from someone. That is a permission ([ftg-guard-integration.md](ftg-guard-integration.md)), and the server must enforce it.

## Questions

**What happens when I run `ftg generate` again on a screen that is on a template?** The form or table file is one you edited, so generation asks before replacing it (`--on-conflict keep` leaves it alone, which is what you want). The generated `*.gen.ts` contract beside it is updated as always. A new field of the API is not in the usage's `fields` until you add it; `ftg validate` reports a required field a form lacks, as it does for any hand-edited form.

**Do generated tests still pass?** Yes. They test the form's data contract (fields, required errors, request body) with a flat layout, and a table's columns from the table itself. Neither depends on the arrangement.

**Permissions?** Unchanged. Rules live in the entity's access file and apply to the worked-out form or table by field, section id and action id. A section id comes from the template, so a rule for a section applies to every form on that template that has it.

**Can a template live in a shared package?** Yes: it is plain data imported by name. The commands only find templates under the project's own `templates` folder, so `list`, `apply` and `upgrade` do not see one that lives elsewhere; `ftg validate` still checks every usage of it.

**How do I see a template's effect before applying?** `ftg template apply … --dry-run` prints what changes on each screen. `ftg preview <feature>` then shows the screen itself.

**Is a usage slower?** No. It is worked out once, when the file is loaded, into the same object a plain schema is.

## Reference

Exported from `ftg`:

| Name | What |
| --- | --- |
| `defineTemplate(template)` | Types a template |
| `fromTemplate(template, use)` | A `FormDef` or `TableDef` from a template and a screen's own half. Never throws |
| `checkTemplate(template)` | The problems of a template file by itself |
| `templateRecord(schema)` | For tools: the template, the usage, `problems` and `leftOut` behind a schema made by `fromTemplate`; `undefined` for a plain one |
| `latestVersion(template)`, `templateVersions(template)` | Version numbers |
| `defineFieldPreset`, `defineColumnPreset` | Typed constants for one field's or column's settings |
| Types | `TemplateDef`, `FormTemplateDef`, `TableTemplateDef`, `TemplateParam`, `FieldSlot`, `ColumnSlot`, `FormUse`, `TableUse`, `FormOverrides`, `TableOverrides`, `ParamRef`, `TemplateProblem` |

A form or table made by `fromTemplate` carries `template: { name, version }` in its data, which is how anything else can tell.

Order of what wins, last first: the screen's `overrides` → the template's place settings → the screen's own field or column.
