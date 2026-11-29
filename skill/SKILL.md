---
name: ftg
description: Work with ftg, the schema-driven forms and tables library for React that generates from an OpenAPI spec. Use whenever the project has an ftg.config.ts or imports from "ftg", "ftg/form" or "ftg/table", and the task is to add, change, wire, test or debug a form, a table, a list page, an edit page, invoice-style lines, table features (search, filters, pagination, grouping, tree, pivot, row editing), field permissions, templates that keep several forms or list pages arranged alike, or anything in *.form.ts, *.table.ts, *.model.ts, *.api.ts, *.access.ts or *.template.ts.
---

# Working with ftg

ftg turns an OpenAPI spec into forms and tables. A CLI reads the spec and writes plain-data schemas into the project; two React engines (`ftg/form`, `ftg/table`) draw them with the project's own UI kit. Your job is almost never to write a form or a table by hand: it is to run the CLI, edit the schema it wrote, and wire the result into a page.

## Rules that always hold

1. **Generate, do not hand-write.** Forms, tables, models and API descriptions come from `ftg generate`. Write a schema by hand only to edit what the CLI produced.
2. **Never edit a `*.gen.ts` file.** It is rewritten on every generation. Put changes in the file beside it (`user.model.ts`, `create-user.api.ts`), which ftg creates once and never touches again.
3. **Run the CLI with flags and `--json`.** There is no terminal to answer questions in. `ftg create` and the `ftg access set` wizard need a person; use `ftg generate form|table` and `ftg access set <entity> --field …` instead. A missing flag exits with code 2 and names the flag.
4. **Run `ftg validate --json` after every change** to a schema, an access file or the spec. Exit code 1 means something is wrong; every problem has a `fix`. Do not finish while it fails.
5. **Schemas are plain data.** No functions, no JSX, no imports of components inside `*.form.ts`, `*.table.ts`, `*.model.ts`, `*.access.ts`. Behaviour is registered by name on `<FtgProvider>` (widgets, data sources, row actions, cells) and referenced by that name.
6. **Respect the folders.** A form or table is its own feature (`src/features/<feature>/`), a model belongs to its entity (`src/entities/<entity>/`), and `src/ftg/` holds only shared wiring. Never put domain code under `src/ftg/`. Read the real paths from `ftg.config.ts` (`paths`, `root`). The structure itself is described in `docs/Front-Structure.md` of the ftg package.
7. **Do not invent what the API cannot do.** A table offers a sort, a filter, grouping or row editing only when the spec supports it; the CLI refuses otherwise and says why. Report that to the user instead of working around it.
8. **Permissions here shape the screen only.** Say so when you add them; the server must enforce the same rules.
9. **A file that calls `fromTemplate(` is on a template.** Its fields are its own; its layout, sections, tools and row actions come from the template. Change those under `overrides` (this screen) or in the template file (every screen), never by adding them beside `fields`. See [reference/templates.md](reference/templates.md).

## Work with the fewest steps

The CLI already knows the project. Ask it before reading files, and let one command do what ten edits would.

| To learn | Run, not read |
| --- | --- |
| Is the project set up, wired and up to date | `ftg doctor --json` (one call; it runs validate too) |
| Which forms and tables exist, which are on a template | `ftg template list --json` (`plain` lists the rest) |
| What a generation would write, and under which names | the same command with `--dry-run --json` |
| What is limited by permissions, and what can be named | `ftg access list --json` |
| What the spec changed since generation | `ftg api diff --json` |

- **Batch.** Pass every operation in one `ftg generate` (`--operation createUser,updateUser`), every feature in one `ftg template apply`. Validate once, after the batch.
- **Read results, not generated code.** The JSON result names every file, component and export. Never open a `*.gen.ts` to learn a field: read the form or table file, which lists them.
- **Edit one file.** A request about how a screen looks is one edit in its `.form.ts` / `.table.ts`. If you are about to make the same edit in a third screen, the project wants a template: say so, and offer `ftg template extract`.
- **Every error carries its `fix`.** Apply it before investigating. `TABLE_FEATURE_UNAVAILABLE` and the like are facts about the API: report them, do not work around them.
- **Stop when validate passes and the project's type check and tests pass.** Do not re-read files to confirm what the result JSON already said.

## The loop

1. Find the spec and the `operationId`. The spec path is in `ftg.config.ts` (`apis.<name>.spec`) or under `openapi/`. Forms come from `POST`, `PUT` and `PATCH` operations; tables from `GET` list operations.
2. Preview the change: add `--dry-run --json` to see which files would be written.
3. Generate (see the commands below). Read `warnings` in the result: each has a `fix`.
4. Edit the schema the CLI wrote if the default is not what was asked for (labels, order, layout, columns, features).
5. Wire it into a page (below), registering whatever the schema names: data sources, custom widgets, row actions.
6. `ftg validate --json`, then the project's type check and tests. Generated `*.test.tsx` files sit beside each component.

## Commands

```bash
ftg init --json                                   # once per project
ftg generate form  --from <spec> --operation createUser,updateUser [--layout two-column] --json
ftg generate table --from <spec> --operation listUsers [--features search+filters+pagination] --json
ftg access set <entity> --field salary --view "{entity}.{field}.view" --edit "{entity}.{field}.edit" --json
ftg access list [entity] --json
ftg template list --json                          # templates, the screens on each, and the screens on none
ftg template extract <feature> <feature> --name crud-list --json   # make one from screens that look alike
ftg template apply crud-list --feature list-users [--param title=name] --json
ftg template upgrade crud-list --dry-run --json   # what a new version changes on each screen
ftg validate --json
ftg doctor --json                                 # setup, wiring, stale specs: each problem with its fix
ftg api diff --json                               # what changed in the spec since generation; writes nothing
ftg preview <feature> --no-open --json            # prints a URL; runs until stopped
ftg preview --inputs --no-open --json             # a page with every input type, live
ftg skill                                         # reinstall this skill after upgrading ftg
```

Every command takes `--json` (one JSON document on stdout), `--cwd <dir>` and, when it writes, `--dry-run`. Exit codes: `0` ok, `1` validation failed, `2` wrong usage or configuration. A file edited by hand since ftg wrote it is a conflict: pass `--on-conflict keep|replace|new` (`new` writes the fresh version beside it as `.new`). Prefer `keep` unless the user asked to regenerate.

Full flags, feature names and result shapes: [reference/cli.md](reference/cli.md).

## Where things are

```
ftg.config.ts                      project root; paths, APIs, registry names
src/ftg/ftg.ui.ts                  the UI kit injection (shadcn/ui components by contract)
src/ftg/registry/index.ts          project widgets and data sources, by name
src/ftg/apis/<api>/conventions.ts  how that backend reports validation errors
src/ftg/access.gen.ts              index of access files (generated)
src/ftg/templates/<name>.template.ts   arrangements shared by several forms or tables
src/entities/<entity>/model/       <entity>.model.gen.ts, <entity>.model.ts, <entity>.access.ts
src/features/<feature>/
  api/<feature>.api.gen.ts         endpoint contract. Never edit
  api/<feature>.api.ts             your overrides of it
  model/<feature>.form.ts          or <feature>.table.ts: the schema (defineForm/defineTable, or fromTemplate). Yours to edit
  ui/<feature>-form.tsx            thin component; .test.tsx beside it
  index.ts                         exports the component and the schema
src/messages/<locale>.json         labels by key
```

## Wiring a page

The provider goes once near the root. Tables also need React Query and a nuqs adapter above them.

```tsx
import { FtgProvider } from "ftg/form";
import { ui } from "@/ftg/ftg.ui";
import { dataSources, widgets } from "@/ftg/registry";
import { access } from "@/ftg/access.gen";          // only when the project has access files

<QueryClientProvider client={queryClient}>
  <NuqsAdapter>
    <FtgProvider ui={ui} apis={{ core }} options={options} dataSources={dataSources} widgets={widgets} navigate={router.push}>
      {children}
    </FtgProvider>
  </NuqsAdapter>
</QueryClientProvider>
```

`options` comes from `src/ftg/options.gen.ts`, which a generation writes when a field or filter needs choices the API can list (import it once it exists). `core` is the project's own API client: `{ request: async ({ method, path, body }) => ({ status, data }) }`. Base URL, auth and headers live there; reuse the project's existing HTTP layer and do not create a second one.

Then render the generated component from its feature:

```tsx
import { CreateUserForm } from "@/features/create-user";
import { UpdateUserForm } from "@/features/update-user";
import { ListUsersTable } from "@/features/list-users";

<CreateUserForm onSuccess={(user) => router.push(`/users/${user.id}`)} />
<UpdateUserForm params={{ id }} onSuccess={() => router.back()} />   {/* loads its record through the paired GET */}
<ListUsersTable />
```

Provider props, the API client contract, data sources, row actions, translations and CSS: [reference/wiring.md](reference/wiring.md).

## Going further

| Task | Read |
| --- | --- |
| Change fields, layout, labels, widgets; lines in a form (invoice lines); conditional fields; what a PATCH form sends | [reference/forms.md](reference/forms.md) |
| Choose table features; columns and cells; totals, grouping, tree, pivot; row actions; editing rows | [reference/tables.md](reference/tables.md) |
| Limit who sees or changes a field, an endpoint or an action; per-user keys at runtime | [reference/permissions.md](reference/permissions.md) |
| Keep several forms or list pages arranged alike; change all of them at once; a file that calls `fromTemplate` | [reference/templates.md](reference/templates.md) |

## When something is wrong

- Start with `ftg doctor --json`: it checks installation, wiring, the stylesheet, stale specs and runs validate, and every entry that is not `ok` has a `fix`.
- `ftg validate --json` → fix each entry of `errors` using its `fix`. Warnings do not fail the run but usually mean something is not wired (`DATA_SOURCE_UNREGISTERED`, `ACTION_UNREGISTERED`).
- "no API client named …": the name in `apis={{ … }}` must match the schema's `operation.api` or `query.api`.
- "tables need these components in ftg.ui.ts": run `ftg generate table` again; it adds them or prints the lines to add.
- Classes missing in the browser: the global CSS needs `@import "ftg/styles.css";` after `@import "tailwindcss";`. `ftg init` adds it when it finds the stylesheet.
- A dropdown with no choices: its data source is not loaded. `OPTIONS_NOT_WIRED` means the provider lacks `options={options}`; `DATA_SOURCES_TO_REGISTER` names the ones to write by hand ([reference/wiring.md](reference/wiring.md)).
- Next.js says "uncached data was accessed outside of `<Suspense>`": the app has `cacheComponents` on. Read `params` in a Server Component under `<Suspense>` and pass the ID to the form ([reference/wiring.md](reference/wiring.md)).
- The spec is the problem (no `operationId`, an inline or union request body, sort fields not listed, `$ref`s into other files): the rules a spec must follow are in `docs/openapi-backend-rules.md` of the ftg package (`node_modules/ftg/docs/`). The error names the section; pass it on to whoever owns the API instead of patching around it.
- `TEMPLATE_…` errors: the screen and its template do not fit. The `fix` lists the fields that would; `TEMPLATE_OUTDATED` means `ftg template upgrade <name> --dry-run --json` ([reference/templates.md](reference/templates.md)).
- A field or column the user asked for is not there: it is not in the spec's schema for that operation. Do not add it to a `*.gen.ts`; tell the user, or override in the `.model.ts` / `.api.ts` beside it if the spec is known to be behind.

## Do not

- Do not write `useForm`, column definitions or fetch calls for something ftg already generates.
- Do not import a UI kit component inside a schema, or shadcn components directly inside ftg wiring; everything goes through `ftg.ui.ts`.
- Do not regenerate with `--on-conflict replace` over a file the user edited unless they asked.
- Do not turn a warning off by deleting the rule or the field it is about.
- Do not copy one screen's arrangement into another by hand when the project has a template for it, and do not paste a template's content into a screen.
