# Templates

A template is one arrangement used by many forms or many tables. The full guide is `docs/templates.md` of the ftg package (`node_modules/ftg/docs/`); this page is what you need to act.

## Recognise the situation

| You see | It means | Do |
| --- | --- | --- |
| `export const x = fromTemplate(someTemplate, { … })` in a `.form.ts` / `.table.ts` | The screen is **on a template** | Fields, labels, choices: edit `fields` / `columns` here. Layout, sections, tools, row actions: they are the template's. Change them for this screen only under `overrides`, or for every screen in the template file |
| `defineForm({ … })` / `defineTable({ … })` | A plain screen | Edit it freely |
| Files in `src/ftg/templates/*.template.ts` | The project has templates | Run `ftg template list --json` before adding a screen of a kind that has one |

Never add `layout`, `sections`, `features` or `rowActions` beside `fields` in a `fromTemplate` call: they are ignored. Use `overrides`.

## Which request needs what

| The user asks | Do |
| --- | --- |
| "Make these list pages / forms consistent", "they should all look like X" | `ftg template extract <features…> --name <name> --json`, read and tidy the template file, then `ftg template apply` on each |
| "Add a list page like the others" | Generate it, then `ftg template apply <name> --feature <new>` |
| "Change all list pages" (page size, a tool, a column width, a section title) | Edit the newest version in the template file. Every screen on it follows |
| "Change it on this page only" | `overrides` in that screen's file |
| A change that could break some screen (new required parameter, another layout, a removed place) | Add the next version number as a copy, change it, write `changes`, then `ftg template upgrade <name> --dry-run --json` and without `--dry-run` |
| "This page should be different from the rest" (many overrides) | `ftg template detach --feature <feature>` and edit it as a plain schema |
| `TEMPLATE_OUTDATED` in validate | `ftg template upgrade <name> --dry-run --json`, show the user the changes, then run it |

## A template file

```ts
// src/ftg/templates/crud-list.template.ts
import { defineTemplate } from "ftg";

export const crudListTemplate = defineTemplate({
  format: 1,
  kind: "table",                                   // or "form"
  name: "crud-list",                               // kebab-case, unique
  description: "A list page: search, filters, paging, edit and delete.",
  versions: {
    1: {
      params: {
        title:  { kind: "field", type: "string", description: "what a person calls the record" },
        status: { kind: "field", type: "enum", optional: true },
        editTo: { kind: "value", type: "string", optional: true },
      },
      table: {
        columns: [{ param: "title", pinned: true, width: 320 }, { param: "status", cell: "badge" }, { rest: true }],
        features: [{ name: "search" }, { name: "filters" }, { name: "view" }, { name: "pagination" }],
        rowActions: [
          { id: "edit", label: { key: "ftg.action.edit", default: "Edit" }, kind: "navigate", to: { param: "editTo" } },
          { id: "delete", label: { key: "ftg.action.delete", default: "Delete" }, kind: "delete", destructive: true, bulk: true },
        ],
        pageSizes: [25, 50, 100], pageSize: 25, density: "compact", defaultSort: { param: "title" },
      },
    },
  },
});
```

A form template has a `form` block instead:

```ts
form: {
  layout: { type: "tabs", columns: 2 },            // "grid" | "tabs" | "wizard"
  sections: [
    { id: "basics", title: { key: "tpl.basics", default: "Basics" }, fields: [{ param: "title", span: 2 }, { param: "status", widget: "segmented" }] },
    { id: "dates",  title: { key: "tpl.dates", default: "Dates" },   fields: [{ rest: true, only: { type: ["date", "datetime"] } }] },
    { id: "more",   title: { key: "tpl.more", default: "More" },     fields: [{ rest: true }] },
  ],
  rules: [{ field: { param: "status" }, disabledWhen: { field: { param: "title" }, op: "empty" } }],
}
```

- **Parameters.** `kind: "field"` (one field or column name), `"fields"` (a list of names), `"value"` (`type: "string" | "number" | "boolean"`, with `default` and `choices`). `type` / `format` on a field parameter is what the field's data must be (`string`, `integer`, `number`, `boolean`, `date`, `datetime`, `enum`, `object`, `array`). `optional: true` lets a screen leave it out.
- **Places** (entries of `sections[].fields` and of `columns`): `{ param: "x", …settings }` or `{ rest: true, only?: { type, widget, cell }, …settings }`. Settings are any keys of a field view (`widget`, `span`, `help`, `options`, …) or column view (`cell`, `width`, `align`, `pinned`, `hidden`, `aggregate`, …). Narrow `rest` places first, one open `{ rest: true }` last.
- **`{ param: "x" }` anywhere a value goes** is replaced by the screen's answer. When the parameter is not given, the nearest list entry around it is left out: a row action without its route, a rule without its field, a feature without its option.
- A table also drops what its own API cannot do (a feature the endpoint does not support, a delete action with no `DELETE` endpoint, `row-edit` with no `edit` block). That is not an error; `leftOut` in `ftg template list --json` says what and why.
- A form never loses a field: what no place takes goes at the end of the last section. In a table such a column is kept, hidden.
- Template labels (section titles) need message keys of their own; add them to `src/messages/<locale>.json` like any label.

## A usage

```ts
export const listPostsTable = fromTemplate(crudListTemplate, {
  version: 1,
  id: "post.list",
  model: postModel,
  query: listPostsApi,                              // a form has `operation`
  params: { title: "title", status: "status", editTo: "/posts/{id}/edit" },
  columns: [ /* every column with header, cell, choices */ ],      // a form has `fields` and `submit`
  filters: [ /* … */ ],
  empty: { title: { key: "post.list.empty", default: "No posts found" } },
  overrides: { columns: { title: { width: 400 } }, features: { export: {}, search: false }, pageSize: 50 },
});
```

Overrides, by kind:

| Form | Table |
| --- | --- |
| `layout: { columns: 3 }` | `columns: { <name>: { width, hidden, … } }` |
| `sections: { <id>: { title, description } }` | `features: { <name>: false \| { …options } }` (an object also adds one the template lacks) |
| `fields: { <name>: { widget, span, … } }` | `rowActions: { <id>: false \| { …changes } }` (a whole action adds one) |
| `rules: [ … ]` (added after the template's) | `pageSizes`, `pageSize`, `density`, `defaultSort` |

What wins: `overrides` → the template's place settings → the screen's own field or column.

## Commands

```bash
ftg template list --json
ftg template extract list-posts list-customers --name crud-list [--params title,status] [--description "…"] [--dry-run] --json
ftg template apply crud-list --feature list-posts,list-customers [--param editTo=/posts/{id}/edit] [--version 1] [--dry-run] --json
ftg template upgrade crud-list [--feature list-posts] [--to 2] [--param summary=excerpt] [--dry-run] --json
ftg template detach --feature list-posts [--dry-run] --json
```

- `extract` compares the screens (all forms or all tables), writes `src/ftg/templates/<name>.template.ts` and **changes no screen**. Fields every screen has and shows become `field` parameters named after the field; a route or option that differs becomes a `value` parameter (`editTo`, `createTo`); a tool or delete action missing only where the API cannot do it stays in the template. Screens whose main column has different names (`title` here, `name` there) share no parameter for it: add one by hand (`title: { kind: "field", type: "string" }`, placed first in `columns`) and pass `--param title=name` where it differs. Result: `template`, `notes` (what differed and was taken from the first feature), and `usages: [{ feature, params, command }]` with the exact `apply` command per screen. With one feature and no `--params` nothing becomes a parameter.
- After `extract`, **your part**: open the file, rename parameters to what they mean (`name` → `title`; rename the same keys in the `--param` values you pass), mark the ones an entity can lack `optional: true`, add a `description`. Then `apply`.
- `apply`: `--param name=value,other=value`, written **once** with every pair (a second `--param` replaces the first); `feature:name=value` targets one feature; a list is `amounts=net,tax`. A `field` parameter fills itself when the screen has a fitting field of the same name. Result: `screens: [{ feature, params, matchedByName, changes, leftOut }]`, `files`, `errors`. If any screen does not fit, nothing is written and each error's `fix` names the `--param` to add. `changes` lists what a person would notice (`~ layout: grid, 2 columns → tabs, 2 columns`); an empty list means it draws the same.
- `upgrade`: `usages: [{ feature, from, to, status: "upgraded" | "current" | "blocked", changes, problems? }]` and `unusedVersions` (blocks that can be deleted from the template file). A blocked screen stays on its version; pass the `--param` its `fix` names.
- `detach`: the file becomes a plain `defineForm` / `defineTable` that draws the same.

Always run `apply` and `upgrade` with `--dry-run --json` first when the user has not seen the changes, and tell them what will change.

## Checks

`ftg validate --json` checks the template files and every screen on them. Codes: `TEMPLATE_PARAM_MISSING`, `TEMPLATE_PARAM_TYPE` (`expected`, `got`, and the fields that fit in `fix`), `TEMPLATE_PARAM_FIELD_UNKNOWN`, `TEMPLATE_PARAM_UNKNOWN`, `TEMPLATE_VERSION_UNKNOWN`, `TEMPLATE_KIND` on a usage; `TEMPLATE_INVALID`, `TEMPLATE_PARAM_UNDEFINED`, `TEMPLATE_SLOT_NOT_A_FIELD`, `TEMPLATE_SLOT_DUPLICATE`, `TEMPLATE_DUPLICATE` on a template; warnings `TEMPLATE_OUTDATED`, `TEMPLATE_UNUSED`, `TEMPLATE_PARAM_UNUSED`, `TEMPLATE_NO_REST`, `TEMPLATE_REST_UNREACHABLE`, `TEMPLATE_OVERRIDE_UNKNOWN`. A usage that does not fit still draws every field, so the app does not break while you fix it.

## Do not

- Do not copy a template's content into a screen to change it: use `overrides`, or `detach`.
- Do not name one entity's field inside a template; ask for it as a parameter.
- Do not make a template for one screen, or for screens that only happen to look alike. Ask the user when unsure.
- Do not delete a version a screen is still on (`ftg template list --json` shows who is on what).
- Do not edit a version in place for a change that could break a screen; add the next version.
- For one field or column reused in many places, export a constant with `defineFieldPreset` / `defineColumnPreset` and spread it into the view. That needs no template.
