# Permissions

Two halves, kept apart:

| Half | Where | Changes |
| --- | --- | --- |
| What needs which permission | One access file per entity, written by `ftg access` | With a commit |
| Which permissions this user has | The app, at runtime, through `<FtgProvider permissions>` | Per user, on the fly |

Forms and tables are never edited for permissions: they look their entity's rules up by name.

**These rules shape the screen. They are not security.** The server must enforce the same rules and leave restricted values out of its responses. Say this when you add them.

## Adding and changing rules

Use the CLI. Do not create the access file by hand.

```bash
ftg access list invoice --json                                   # what can be named: fields, operations, actions
ftg access set invoice --view invoice.view --json                # who sees the entity at all
ftg access set invoice --field total,discount --view "{entity}.{field}.view" --edit "{entity}.{field}.edit" --json
ftg access set invoice --operation updateInvoice --require invoice.update --json
ftg access set invoice --action delete --require invoice.delete --record-action delete --json
ftg access remove invoice --field discount --json
```

It writes `src/entities/invoice/model/invoice.access.ts` and the index `src/ftg/access.gen.ts`:

```ts
export const invoiceAccess = defineAccess({
  format: 1,
  entity: "invoice",
  view: { key: "invoice.view" },
  operations: { updateInvoice: { key: "invoice.update" } },
  fields: { total: { view: { key: "invoice.total.view" }, edit: { any: [{ key: "invoice.total.edit" }, { key: "admin.all" }] } } },
  actions: { delete: { use: { key: "invoice.delete" }, recordAction: "delete" } },
});
```

A requirement is one key, `{ all: [...] }` or `{ any: [...] }`. Keys are names the backend defines; ask the user for the project's naming rather than inventing a scheme, and reuse keys already listed by `ftg access list`.

## Wiring

```tsx
import { createPermissionStore, FtgProvider } from "ftg/form";
import { access } from "@/ftg/access.gen";

export const permissions = createPermissionStore();     // starts "loading": nothing protected is drawn

// after sign-in, and whenever the user, tenant or role changes
permissions.set(await api.myPermissions(), user.id);    // string[] of keys, and who they are for; every form and table follows
// permissions.reset() on sign-out, permissions.setStatus("error") when loading them failed

<FtgProvider access={access} permissions={permissions} …>
```

If the app already has a permission hook or store, pass an adapter instead of the store:

```ts
const permissions: PermissionAdapter = {
  useStatus: () => (useSession().ready ? "ready" : "loading"),
  useCheck: () => useSession().can,                     // (key: string) => boolean
};
```

Both `access` and `permissions` are needed as soon as any entity has rules. Rules without an adapter, or with permissions still loading or failed, show nothing protected: when in doubt the answer is no.

## What a rule does

| Rule | Form | Table |
| --- | --- | --- |
| Entity `view` or the endpoint's key missing | Not drawn (`deniedFallback`) | Not drawn, no request |
| Field `view` missing | Hidden, not validated, not sent | Column and its filter removed |
| Field `edit` missing | Read-only, not sent | Not editable in `row-edit` / `batch-edit` |
| Action key missing | — | Row action, bulk action or table tool removed |

Table tools are limited by feature name: `--action export`, `--action batch-edit`.

## Per record

The API can decide per row by sending capabilities on each record:

```json
{ "id": "…", "capabilities": { "update": true, "delete": false, "fields": { "total": { "view": true, "update": false } } } }
```

- `recordScoped: true` on a field (`--record-scoped`): the row must also allow it; a cell it denies shows "—".
- `recordAction: "delete"` on an action (`--record-action delete`): removed for rows whose `capabilities.delete` is not `true`.
- `capabilities.update: false`: the record is read-only in forms and cannot be edited in a table.

A row that does not answer is denied.

## Limited fields and saving

A field the user may not change is never sent. With a `PATCH` endpoint that is safe: absent means unchanged. With a `PUT` endpoint the record goes out without that field, so `ftg validate` warns (`ACCESS_FULL_UPDATE`). Fix it by generating the form from the PATCH endpoint, or, only if the backend really keeps the stored value of a missing field, by setting `ignoresUnauthorizedFields: true` in the api file. Do not set that flag to make the warning go away.

The second argument of `set` (or `permissions.setScope(id)`) is the scope: a user ID, with the company or tenant when there is one. When it changes, tables fetch again and drop what was cached, selected or being edited, and forms start over. Always pass it in an app where the user or tenant can change without a full page load. An adapter of the project's own gets the same by adding `useScope`.

## Sections, slots, strict mode

- `sections: { pay: { key } }` hides a form section (by section id; `updateUser:pay` for one form). Its fields are neither validated nor sent.
- `slots: { history: { key } }` limits a named part of a table: the row details a `row-expand` feature names in `options.slot`.
- `public: ["listUsers", "export"]` or `public: true` declares forms, tables and actions open on purpose. Only strict mode reads it.
- Strict mode is `access: { strict: true }` in `ftg.config.ts`: `ftg validate` then fails with `ACCESS_UNDECLARED` for every form, table and action that has no rule, is not covered by the entity's `view`, and is not public. Do not switch it on for a user; if it is on, fix each error with the `ftg access set` command in its `fix`, asking which key or whether public is meant.
- `ftg access inventory --json` lists every place with its status (`limited`, `inherited`, `public`, `open`) and `undeclared`: use it to answer "what is not protected?".

## Checks

`ftg validate` fails on a rule that names a field or endpoint that does not exist (after an API rename the thing it protected would be open), a malformed requirement, and an access file missing from the index (`ftg access sync` repairs it). With `registry.permissionKeys` in `ftg.config.ts`, any key outside that list fails too.
