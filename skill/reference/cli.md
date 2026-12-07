# ftg commands

Run with `npx ftg …` (or the project's package runner). Every command accepts `--json` and `--cwd <dir>`. With `--json` the command prints one JSON document and never asks a question. Without a terminal it never asks either: a missing flag is an error with exit code 2.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | `ftg validate` found errors (also after a generation: see `validate` in the result) |
| 2 | Wrong usage or configuration: a missing flag, an unknown operation, a feature the endpoint cannot support |

An error result looks like `{ "ok": false, "errors": [{ "code", "message", "fix" }] }`. Read `fix` first.

## ftg init

Sets up a project once: checks shadcn/ui, writes `ftg.config.ts`, `src/ftg/ftg.ui.ts`, the registry and conventions files, and installs this skill.

```bash
ftg init --json [--root src/ftg] [--features src/features] [--entities src/entities] [--api core] [--locales en,fa] [--install-shadcn] [--tables] [--kit custom --ui @acme/ui/ftg] [--no-skill] [--dry-run]
```

`--kit custom --ui <module>` uses the project's own kit instead of shadcn/ui: `ftg.ui.ts` imports every primitive, under its contract name, from that module, and no command ever runs the shadcn CLI. `result.kit` says which kit the project uses. Such projects often lint imports through a unit's `index.ts` only; `entityImports: "entry"` in `ftg.config.ts` makes forms and tables import the model from the entity entry, and `importStyle: "alias"` makes every generated import use the tsconfig alias (`@/...`) instead of a relative path (`ALIAS_MISSING` when tsconfig.json has no alias for a file).

`--tables` also installs the components tables draw with. shadcn/ui on Radix and on Base UI both work: for Base UI (`"style": "base-…"` in components.json) `ftg.ui.ts` wraps a few components with adapters from `ftg/base-ui`. `result.shadcn.base` says which was found.

`nextSteps` in the result lists what is still to do by hand (dependencies, the CSS import, the provider).

## ftg generate form

```bash
ftg generate form --from openapi/api.yaml --operation createUser,updateUser --json
```

| Flag | Meaning |
| --- | --- |
| `--from` | Spec file (`.json`, `.yaml`) or URL. Required |
| `--operation` | operationId(s) of `POST`, `PUT` or `PATCH` endpoints, comma-separated. Required |
| `--layout` | `single`, `two-column` (default), `sections`, `tabs`, `wizard`. One for all, or per operation: `createUser=tabs,updateUser=single` |
| `--feature` | Feature folder per operation: `createUser=new-user`. Default: the operationId in kebab-case |
| `--api` | Named API from `ftg.config.ts`. Default: `defaultApi` |
| `--no-tests` | Do not write `*.test.tsx` files |
| `--on-conflict` | `keep`, `replace` or `new` for files edited by hand |
| `--dry-run` | List what would be written |

## ftg generate table

```bash
ftg generate table --from openapi/api.yaml --operation listUsers --features filters+pagination+view --json
```

Same flags as forms, minus `--layout`, plus:

| Flag | Meaning |
| --- | --- |
| `--operation` | operationId(s) of `GET` list endpoints |
| `--features` | Table features joined with `+`. One list for all, or per operation: `listUsers=search+pagination`. Default: what the endpoint supports |
| `--install-shadcn` | Add the components tables draw with (`table checkbox dropdown-menu badge skeleton dialog`) when some are missing, instead of failing with `UI_COMPONENTS_MISSING` |

Feature names: `search`, `filters`, `column-search`, `view`, `refresh`, `export`, `column-resize`, `column-reorder`, `column-pin`, `row-selection`, `bulk-actions`, `virtual-scroll`, `grouping`, `tree`, `pivot`, `row-expand`, `row-edit`, `batch-edit`, `pagination`, `row-count`, `totals`, `create`. What each needs is in [tables.md](tables.md). A feature the endpoint cannot support fails with `TABLE_FEATURE_UNAVAILABLE` and the reason; two that cannot be combined fail with `TABLE_FEATURE_CONFLICT`.

Generating again without `--features` keeps the features chosen before.

## Result of a generation

```json
{
  "ok": true,
  "command": "generate form",
  "files": [{ "path": "src/features/create-user/model/create-user.form.ts", "action": "create" }],
  "forms": [{ "entity": "user", "feature": "create-user", "operation": "createUser", "file": "…", "component": "…", "exportName": "createUserForm" }],
  "tables": [],
  "dataSources": { "generated": [{ "name": "category.options", "operation": "listCategories", "file": "…" }], "toRegister": ["reviewer.options"] },
  "warnings": [{ "code": "UNPAIRED_FIELD", "message": "…", "fix": "…" }],
  "validate": { "ok": true, "errors": [], "warnings": [] }
}
```

`action` is one of `create`, `overwrite`, `unchanged`, `exists` (a create-once file that is already there), `keep`, `replace`, `new`. Nothing is written unless every file can be: a conflict without `--on-conflict` stops the run with exit code 2 and lists the files.

## ftg validate

```bash
ftg validate --json
```

Checks every model, API description, form, table, access file and template (and every screen on one): unknown fields, widgets, cells and features, options that point at nothing, schemas that are not plain data, message keys missing from the catalog. `errors` fail the run (exit 1); `warnings` do not. `checked` counts what was looked at.

## ftg access

```bash
ftg access set user --view user.view --json
ftg access set user --field salary,bonus --view "{entity}.{field}.view" --edit "{entity}.{field}.edit" --json
ftg access set user --operation updateUser --require user.update --json
ftg access set user --action delete --require "user.delete|admin.all" --record-action delete --json
ftg access set user --section pay --view user.pay.view --json       # a form section; updateUser:pay for one form only
ftg access set user --slot history --view user.history --json       # a named part of a table (row details)
ftg access set user --public listUsers,export --json                # strict mode: open to whoever can see the entity; "*" for all
ftg access remove user --field bonus --json        # or --view, --operation, --action, --section, --slot, --public, --all
ftg access list [user] --json                      # rules, what can be named, every key in use
ftg access inventory [user] --json                 # every place a rule can apply, with its status, and what nothing was said about
ftg access sync --json                             # rebuild the index after moving access files by hand
```

A requirement is one key, all of several (`a+b`) or any of several (`a|b`). `{entity}`, `{field}`, `{operation}` and `{action}` are filled in. `ftg access set` with no rule flags is a wizard and needs a terminal: always pass flags.

## ftg template

```bash
ftg template list --json                          # templates, versions, parameters, the screens on each (and their version), screens on none
ftg template extract list-posts list-customers --name crud-list [--params title,status] [--description "…"] --json
ftg template apply crud-list --feature list-posts,list-customers [--param editTo=/posts/{id}/edit] [--version 1] --json
ftg template upgrade crud-list [--feature list-posts] [--to 2] [--param summary=excerpt] --json
ftg template detach --feature list-posts --json   # back to a schema of its own that draws the same
```

One arrangement for many forms or tables. `extract` writes `src/ftg/templates/<name>.template.ts` and changes no screen; its result has the `apply` command for each. `apply` and `upgrade` rewrite the screen's `.form.ts` / `.table.ts` and list what changes on it (`changes`); a screen that does not fit is an error whose `fix` names the `--param` to pass, and `apply` then writes nothing at all. `--param` takes `name=value` pairs separated by commas, `feature:name=value` for one feature, and `amounts=net,tax` for a list of fields. All but `list` take `--dry-run`. Shapes, results and the workflow: [templates.md](templates.md).

## ftg doctor

```bash
ftg doctor --json
```

Checks the whole setup and writes nothing: `checks: [{ id, status: "ok" | "warn" | "fail", message, fix }]` and `summary`. Exit code 1 when a check fails. Ids: `config`, `package`, `peers`, `ui-file`, `ui-kit`, `styles`, `spec` (or `spec:<entity>` when its spec changed or is gone), `options`, `access`, `tests`, `preview`, `skill`, `next`, `validate`, `templates` (screens on an old version of their template), `templates-unused`. Run it first when something does not render, and after upgrading ftg.

## ftg api diff

```bash
ftg api diff [entity] [--from <spec>] [--exit-code] --json
```

The spec now against the generated contracts: `changes: [{ entity, operation?, where: "form" | "table" | "entity", field?, code, message, breaking }]`, `summary` and `upToDate`. `breaking` means what is generated today does not work against that spec until it is generated again. `--from` compares with another spec file; `--exit-code` exits 1 on any difference. It never writes: to follow the spec, run the generate command again.

## ftg preview

```bash
ftg preview create-user --no-open --json
```

Serves one generated form or table with the project's components against a stand-in backend and prints `{ "url": … }`. It runs until stopped, so start it in the background and stop it when done. `tailwind: "none"` with a `PREVIEW_UNSTYLED` warning means the page has no styles; its `fix` is the package to install.

```bash
ftg preview --inputs --no-open --json
```

Serves the gallery instead: every input type on one page, each with live examples, the request body an example would send, and the lines to write in a form file. Needs nothing generated. The result has `kind: "inputs"`, `widgets` (the names shown) and `projectWidgets` (names the project registered, which this page cannot draw). `--inputs` cannot be combined with a feature. Point a user at it when they ask what an input looks like or which one to use.

## ftg skill

```bash
ftg skill [--dir .claude/skills] [--agents] [--on-conflict keep|replace|new] [--dry-run] --json
```

Installs or updates this skill in the project (`.claude/skills/ftg/`). `--agents` also adds a short pointer to it in `AGENTS.md`. Run it after upgrading ftg.

## ftg create

A guided wizard for people. It needs a terminal, so do not run it; it prints the equivalent `ftg generate …` command at the end, which is what you use.
