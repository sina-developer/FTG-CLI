# FTG + Guard: Permissions Integration — Design Doc

Oct 1, 2026 · @Sina

## Overview

The permission spec (low-level spec, adoption prompt) is the source of truth for authorization. It is adopted **as written**. **Guard** is the packaged implementation of that spec, published to npm, so every project gets it by installing a package instead of building `src/shared/permissions/` again. FTG gains permission support as an **opt-in feature** that consumes the spec's contracts through an adapter: a project that does not enable it sees no change in behavior, schemas or bundle.

Everything FTG needs beyond the spec is defined here, on the FTG side, within the spec's rules. The review notes record where each point is handled; none of them require changes to the spec.

This doc covers:

- How Guard packages the spec's modules.
- The adapter boundary between FTG and Guard.
- How FTG uses the spec's contracts, and the FTG-side conventions built on them.
- What permission support adds to FTG schemas, forms, tables, conventions, CLI, skills and tests.
- Step-by-step setup in a Next.js or Vite project.

It does not change any existing decision in [forms-tables-system.md](forms-tables-system.md); it adds to it.

Principles from the spec, unchanged:

- Deny by default: unknown keys, missing grants, missing row decisions, loading failures, expiry and context mismatch all deny.
- Capabilities (`finance.invoice.update`), never role names, in feature code and schemas.
- View and edit are separate decisions.
- The server is the authority. Everything in Guard and FTG improves UX and reduces leakage; it never authorizes a request.
- Restricted values are absent from responses, not hidden by the UI.

```mermaid
flowchart LR
  subgraph server [Server / backend]
    AU["Authorization authority<br/>grants, row + field checks"]
  end
  subgraph guard [Guard packages]
    GC["guard/core<br/>catalog, evaluator, snapshot"]
    GR["guard/react<br/>provider, hooks, gates"]
    GN["guard/next<br/>server helpers"]
    GF["guard/ftg<br/>FTG adapter"]
  end
  subgraph ftg [FTG]
    PA["Permission adapter<br/>interface in data-core"]
    EN["ftg/form · ftg/table"]
  end
  AU -- "snapshot" --> GN
  AU -- "rows + capabilities" --> EN
  GN --> GR
  GC --> GR
  GR --> GF
  GF --> PA
  PA --> EN
```

## Guard packages

Guard follows the spec's own module boundaries (02 §2), grouped by runtime so a Vite app never pulls server code and FTG never pulls Next.js code. The spec already requires server-only code to stay out of client exports; the package split enforces it.

| Package         | Runs on            | Spec modules it ships                                                                    |
| --------------- | ------------------ | ---------------------------------------------------------------------------------------- |
| `@guard/core`   | Anywhere, no React | `types.ts`, `evaluate.ts`, `presentation.ts`, `navigation.ts`, catalog helpers, snapshot runtime validation |
| `@guard/react`  | Client             | `provider.tsx`, `hooks.ts`, `gate.tsx`, link and navigation adapters                      |
| `@guard/next`   | Next.js server     | `server.ts` helpers (`server-only`), App Router and Pages Router integration (02 §6)       |
| `@guard/ftg`    | Client             | The spec's table and input adapters (`adapters/`), delivered as FTG's permission adapter  |

- Published to the public npm registry under a scope the organization owns (scope name is an open item).
- `react` and `react-dom` are peer dependencies. `@ftg/data-core` is a peer dependency of `@guard/ftg` only.
- Versioned with Changesets, independently from FTG. `@guard/ftg` declares the FTG adapter interface version it implements.
- The spec's adoption steps (inventory, invoice pilot, module-by-module migration) stay as written; they now describe adopting Guard in an existing app.

### What stays in the project

Guard ships mechanisms; each project owns its policy, as the spec already states:

| Project-owned                 | Spec reference                                                          |
| ----------------------------- | ----------------------------------------------------------------------- |
| Permission catalog            | 02 §3 `permissionCatalog`, module-owned declarations                    |
| Authority adapter             | 02 §5 endpoints, 02 §6 server adapters                                  |
| Navigation tree               | 02 §8                                                                   |
| Server data adapters          | 02 §6, §9 mutation order                                                |
| Role → grant assignments      | 01 §5, managed by the authority                                         |

### Do

- Keep `@guard/core` free of React and framework imports; it is the shared base for server and client.
- Implement the spec's contracts exactly; when Guard needs more, add it on the Guard or FTG side without changing the spec's meaning.

### Don't

- Ship any catalog, role or grant in Guard.
- Import `@guard/next` from client code or from `@guard/ftg`.

## How FTG uses the spec's contracts

FTG consumes the spec's types as they are. Where FTG needs a convention the spec leaves open, it is defined here and stays within the spec's rules.

### Catalog and keys

The project writes `permissionCatalog` exactly as in 02 §3. Guard adds one registration line so other packages (FTG schemas included) see the project's `PermissionKey` type, and FTG's CLI emits the catalog as JSON so `ftg validate` can check keys without running app code:

```ts
// src/permissions/catalog.ts — illustrative; the catalog itself is the spec's 02 §3
export const permissionCatalog = { /* spec's catalog */ } as const;

declare module "@guard/core" {
  interface Register { catalog: typeof permissionCatalog }
}
```

### Requirements

The spec's `Requirement` (`{ key }`, `{ all }`, `{ any }`, non-empty, no `not`, no wildcards) is used directly in FTG schemas. It is plain data, which is exactly what FTG schemas require.

### Record capabilities

FTG reads the spec's `RecordCapabilities` from each row as returned by the backend (02 §5 list envelope), without changing its type:

| Capability entry                 | FTG uses it for                                                        |
| -------------------------------- | ---------------------------------------------------------------------- |
| `view`                           | Row visibility (rows the user cannot view should not be returned at all) |
| `update`                         | Inline editing, edit forms, submit buttons                             |
| Any other boolean (`approve`, and whatever a backend adds, such as `post` or `cancel`) | Record actions: a row action with `recordAction: "approve"` reads `capabilities.approve` |
| `fields[path]`                   | Record-scoped field and cell decisions                                 |

A record action whose boolean is missing denies, per the spec's deny-by-default rule.

### Field paths (FTG convention)

The spec's `fields` map is keyed by string, so FTG defines how keys address nested data, as needed by the spec's line-item checks (02 §9):

- Dots for objects: `customer.name`.
- `[]` for every item of an array: `lines[].price`.
- `lines[3].price` only when the backend sends per-item decisions; otherwise the `[]` entry applies to all items.
- A record-scoped field with no entry denies (02 §3).

### Create forms (FTG convention)

The spec requires a create-field contract and forbids treating a missing row decision as permission (02 §9). FTG's contract:

- Each field may declare a `create` requirement; if omitted, the field's `edit` requirement applies.
- Create decisions are global only; there is no record yet.
- A field the user cannot create is hidden unless the user can view it (then shown disabled with the server default, if the API provides one).
- The server supplies defaults for, or rejects, required fields the user cannot set (as the spec states); FTG never forces a user to fill a field they cannot edit.

### Snapshot lifecycle and scope key

The spec's provider rules apply as written (02 §7). Two configuration points matter to FTG:

- **Refresh before expiry.** Set the provider's refresh interval well below the snapshot lifetime (the spec's recommended 60-second maximum age does this when snapshots live longer). Expiry is then reached only after real refresh failures, so a short network error does not blank the screen, while an expired snapshot still denies immediately.
- **Scope key.** The adapter builds it from the snapshot's own fields: `subjectId + tenantId + companyId + policyRevision`. Whenever the spec's context generation changes (logout, account or company switch, revision change; 02 §12), the adapter emits a context change with the new scope key. FTG listens to it (see Context switching).

### Do

- Use the spec's types directly; never fork them inside FTG.
- Document every FTG-side convention here, so the spec stays the single source for authorization rules.

### Don't

- Infer permissions from role names, URLs, labels or local storage.
- Treat a missing capability entry as allowed.

## The adapter boundary

FTG does not import Guard. `@ftg/data-core` defines a small **permission adapter** interface, the same pattern as the UI contract and the i18n adapter. `@guard/ftg` implements it; a project with a different permission system can implement it too.

| Adapter member       | Purpose                                                                        |
| -------------------- | ------------------------------------------------------------------------------ |
| `useEvaluate(req)`   | Hook: evaluate a requirement → `{ allowed, status }` (`ready`, `loading`, `error`) |
| `useStatus()`        | Hook: overall permission state, so engines can render loading or disabled states |
| `scopeKey()`         | Current scope key, prefixed to every FTG query key                             |
| `onContextChange(fn)`| Subscribe to context changes; FTG clears caches, forms and drafts               |
| `catalogKeys`        | Optional: known keys, for dev-time diagnostics                                 |

Rules:

- **No adapter configured, no permission declarations:** FTG behaves exactly as today.
- **Permission declared in a schema but no adapter configured:** `ftg validate` fails, and at runtime the engine denies (renders nothing for that surface) with a dev error. Never silently allowed.
- While status is `loading` or `error`, protected surfaces render as denied; mutation controls are disabled.

### Do

- Keep the adapter interface small and versioned; an addition is minor only if optional.
- Test FTG against a fake adapter as well as `@guard/ftg`.

### Don't

- Import `@guard/*` in any `@ftg/*` package.
- Let a missing adapter mean "allow".

## Schema additions

Every surface FTG renders can carry a `permission` declaration. All of it is optional and serializable.

| Surface              | Declaration                                                                  | Denied behavior (default)                     |
| -------------------- | ---------------------------------------------------------------------------- | --------------------------------------------- |
| Form / table         | `permission: { view }`                                                       | Not rendered; `deniedFallback` slot if set    |
| Section, tab         | `permission: { view }`                                                       | Removed, tab trigger and panel together       |
| Field                | `permission: { view, edit, create?, recordScoped? }`                         | No view → hidden; view without edit → disabled |
| Column               | `permission: { view, edit?, recordScoped? }`                                 | Global denial → column removed; row denial → "—" |
| Row / bulk action    | `permission: { use, recordAction? }`, optional `denyMode: "disable"`         | Hidden; disabled only when `denyMode` says so |
| Toolbar action, export | `permission: { use }`                                                      | Hidden                                        |
| Slot                 | `permission: { view }`                                                       | Not mounted                                   |

`recordScoped: true` means the row's capabilities must also allow the field (`fields[path]`); a missing entry denies. `recordAction: "approve"` maps an action to the row's `capabilities.approve` boolean.

```ts
// illustrative
export const invoiceTable = defineTable({
  model: invoiceModel,
  permission: { view: { key: "finance.invoice.view" } },
  columns: [
    "number",
    "status",
    { name: "amount",
      permission: { view: { key: "finance.invoice.amount.view" },
                    edit: { key: "finance.invoice.amount.update" },
                    recordScoped: true } },
  ],
  rowActions: [
    { action: "invoice.approve",
      permission: { use: { key: "finance.invoice.approve" }, recordAction: "approve" } },
  ],
  export: { permission: { use: { key: "finance.invoice.export" } } },
});
```

### Effective state of a field or cell

FTG combines all inputs restrictively; no later input can loosen an earlier denial.

| Step | Input                                   | Result                                               |
| ---- | --------------------------------------- | ---------------------------------------------------- |
| 1    | Permission status not `ready`           | Hidden (protected) / disabled (mutations)            |
| 2    | Parent surface (form, section, tab) denied | Hidden                                            |
| 3    | Global `view` denied                    | Hidden (form) / column removed (table)               |
| 4    | Row `fields[path].view` denied (record-scoped) | Hidden (form) / "—" (table cell)              |
| 5    | `visibleWhen` rule false                | Hidden                                               |
| 6    | Global `edit` (or `create`) denied      | Disabled                                             |
| 7    | Row `update` or `fields[path].update` denied | Disabled                                        |
| 8    | `disabledWhen`, business state, busy, original `disabled` | Disabled                           |
| 9    | Otherwise                               | Enabled                                              |

A rule can never show what a permission hides; a permission never re-enables what business state disabled.

### Details view

A field denied for viewing is **hidden** in the read-only details view, consistent with forms. Only tables use the "—" placeholder, because tables must keep column alignment.

### Do

- Reuse one capability across surfaces (the menu, page and table use the same `view`).
- Declare `recordScoped` explicitly per field; never let a missing row decision fall back to the global one.

### Don't

- Create a capability per DOM node without a business reason.
- Use `visibleWhen` to implement permissions.

## Model, reading and writing

### Denied is its own state

A restricted field is **absent** from the response. Without care, Zod parsing of the read shape would reject every restricted row. With permission support enabled:

- The read shape parses permission-aware: a field marked denied by the row's capabilities (or by global view) may be absent, and is stored as **denied**, distinct from `null` and from missing-by-error.
- Formatters, cell renderers, tooltips and transforms never receive a denied field; they are not called for it.
- A denied field missing while a capability says it should be present is a contract error, reported in development and logged.

### Writes: changed fields only

For updates of a guarded resource, FTG submits only fields that are **authorized and changed** (from react-hook-form's dirty state). An absent field means "unchanged", never "set to null".

- `toWrite` runs on the changed fields only; the empty → `null` transform applies only to a field the user actually emptied.
- Hidden fields are unregistered: not validated, not submitted, not kept in state.
- Disabled fields are not validated client-side and not submitted.

### Update method (decision)

Conventions gain an `update` setting per API:

| Setting                    | Behavior                                                        | Allowed for guarded resources |
| -------------------------- | --------------------------------------------------------------- | ----------------------------- |
| `"patch"` (recommended)    | Changed authorized fields only                                  | Yes                           |
| `"put"` + `ignoresUnauthorizedFields: true` | Full body; backend documents that it ignores fields the user cannot edit and keeps their stored values | Yes |
| `"put"` without the flag   | Full body; hidden fields would be overwritten                   | No: `ftg validate` fails      |

This keeps PUT-only backends usable when they are safe, and fails closed when they are not. Unguarded resources keep today's behavior.

### Do

- Treat every missing value in a guarded response as "unknown" until capabilities say why.
- Send PATCH for guarded updates whenever the backend allows.

### Don't

- Fill denied fields with fake values (`0`, `"***"`) in the Model; masking is rendering only.
- Submit disabled or hidden fields "to be safe".

## Conventions additions

Each named API's conventions file gains:

| Convention          | Describes                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------ |
| Row capabilities    | Where they are: a field on each row (`row.capabilities`) or a side map keyed by row ID      |
| Policy context      | Where `policyRevision` and `{ tenantId, companyId }` are in list and detail responses       |
| Update method       | `patch` or `put` (+ `ignoresUnauthorizedFields`), see above                                |
| Error mapping       | `401` → session loss, `403` → denied operation, `409` → conflict, `503` → permission service down |

- The generator excludes the capabilities field from the Model; it is metadata, not data.
- If the response's policy revision differs from the Guard snapshot's, FTG freezes interactions on that table or form, asks Guard to refresh, and refetches. Mismatched revisions are never combined.
- Tree data: every child row carries its own capabilities, including lazily loaded children.

## Context switching and caching

- Every FTG query key is prefixed with the adapter's scope key: `[scope, api, resource, operation, params]`. Cache entries of different users, companies or policy revisions can never be mixed.
- On `contextChange`, FTG: cancels in-flight queries and mutations of the old scope → removes the old scope's cached data → resets open forms, inline editors and row drafts → closes open dialogs and drawers → refetches under the new scope. Late responses from the old scope are dropped.
- On permission loss for a surface that is currently open, FTG unregisters newly hidden fields, removes their errors and draft values, and moves focus to a safe control.
- Persisted table preferences (local storage) store column IDs only, never values, and are filtered against current permissions on load.
- Writes are never retried automatically after a `403` or a grant refresh.

### Do

- Let Guard own the context; FTG only reacts to its events.
- Keep scope keys out of URLs.

### Don't

- Share a React Query cache entry across scopes.
- Restore restricted draft values after the user regains access.

## Forms with permissions

- Hidden fields are removed together with label, help text, error, required marker and any related picker.
- The effective Zod schema is built for the current permission state: hidden fields are omitted, disabled fields are not validated.
- Create forms use `create` requirements (falling back to `edit`); no record capabilities exist yet.
- Repeaters use `lines[].price` paths; an item-level decision applies when the backend sends it.
- A disabled field may render as a display value (the details-view renderer) when `deniedEditMode: "display"` is set; the default is a native disabled control.
- Submit buttons use the form's `edit` or `create` permission and the row's `update` capability.
- Server field errors for fields the user cannot see are shown as a form-level error without the field name.

## Tables with permissions

| Concern                  | Behavior                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| Columns                  | Globally denied columns are removed before TanStack Table sees them                            |
| Row-denied cells         | Neutral "—", formatter, tooltip and editor not invoked, accessible name has no value          |
| Saved preferences        | Cannot restore denied columns; they are dropped on load                                        |
| URL state (nuqs)         | Sort, filter or grouping on a denied column is removed from the URL on load                    |
| Filters and sorting      | Not offered on denied columns; record-scoped columns are server-sortable only if the backend handles it safely |
| Grouping                 | Not offered on globally denied columns; on record-scoped columns, denied rows form one "Restricted" group with no count of hidden values |
| Aggregates               | Only on columns that are globally viewable and not record-scoped, or computed by the server     |
| Inline editing           | Requires global edit, row `update` and `fields[path].update`; a `403` rolls back the optimistic change and refreshes the row |
| Keyboard, paste, fill-down, copy | Go through the same checks as editing and viewing                                      |
| Row actions              | Hidden unless global `use` and (when set) the row's `capabilities[recordAction]` allow; `denyMode: "disable"` opt-in   |
| Bulk actions             | Eligibility computed per selected row; the whole batch is rejected by default when any row is ineligible; partial execution only when the action declares per-row results |
| Export and clipboard     | Only authorized rows and fields; denied cells export empty; server export rechecks everything   |
| Custom cells, slots, row drawers | Receive the authorized row (denied fields absent) and a capability helper, never the raw response |

## Templates, generation, CLI and skills

### Templates

Permission keys are **template parameters**, because templates are not tied to one module: a CRUD list template declares `viewPermission`, `createPermission`, `exportPermission` and per-action parameters; each usage passes the resource's keys. `ftg validate` checks that every passed key exists in the catalog.

### Generation

- The generator may **propose** keys following `<module>.<resource>.<action>` and `<module>.<resource>.<field>.<view|update>`, or read them from an OpenAPI extension if the backend provides one (`x-permission` on operations and properties, name to confirm with backend teams).
- Proposed keys are marked unconfirmed in `*.source.json`; `ftg doctor` lists them until a person confirms they exist in the catalog.
- The generator never writes catalog entries or role assignments.

### CLI

| Command / flag                         | Does                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| `ftg init --guard`                     | Wires the `@guard/ftg` adapter, the catalog JSON path and the capabilities conventions  |
| `ftg validate`                         | Checks every key against the catalog, update method safety, adapter presence            |
| `ftg doctor`                           | Unconfirmed keys, guarded resources without capabilities convention, unused keys        |
| `ftg guard inventory`                  | Lists every FTG surface (forms, sections, fields, columns, actions, exports) with its requirement or public status, as JSON or a table; this is the migration inventory the permissions design asks for, generated instead of hand-written |

### Strict mode (opt-in per project)

`ftg.config.ts` → `guard: { strict: true }`. In strict mode every form, table, action and export must declare a permission or be explicitly `public: true`; `ftg validate` fails otherwise. Without strict mode, undeclared surfaces are unguarded (today's behavior) and `ftg guard inventory` lists them.

### AI skills

| Skill                  | Flow                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `/guard-resource`      | Read a resource's schemas → propose requirements from the catalog → write declarations → `ftg validate` → render each persona in preview |
| `/guard-inventory`     | `ftg guard inventory` + non-FTG surfaces (menus, pages, links) → coverage report and gaps      |

Skills never add catalog keys or role assignments on their own; they ask.

### Do

- Generate the inventory from schemas instead of maintaining it by hand.
- Turn on strict mode for projects with sensitive data from day one.

### Don't

- Accept proposed keys without confirmation.
- Mark a surface `public` to silence strict mode.

## Testing

`@ftg/testing` adds permission support:

- **Personas** as fixtures, taken from the spec (01 §6): no-access, viewer, editor, field-restricted editor, approver; each is a snapshot plus row-capability rules.
- **MSW handlers** that apply persona capabilities to generated fixtures: denied fields are omitted and capabilities attached, so previews and tests behave like a real backend.
- **Helpers:** render a schema as a persona; assert a field is absent from the DOM and from the submitted payload; assert a denied column is gone and a row-denied cell shows "—".
- `ftg preview --persona editor` previews a schema as a persona.

| Level            | Scenarios                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| FTG unit         | Effective-state table above; denied state in Model parsing; changed-fields payload; update method validation |
| Forms            | Hidden field absent from validation and payload; create vs edit requirements; repeater paths; revocation clears drafts |
| Tables           | Column removal; mixed row cells aligned; formatter not called for denied cells; prefs and URL cannot restore columns; bulk rejection; export projection |
| Context          | Scope switch clears cache and forms; late responses dropped; revision mismatch freezes and refetches |
| Templates        | Every template rendered for every persona in Storybook                                             |
| Accessibility    | No focus target or accessible name for denied content; disabled custom widgets cannot activate     |

## Setup

### 1. Install

- Guard from npm: `@guard/core`, `@guard/react`, `@guard/ftg`, plus `@guard/next` in Next.js apps.
- FTG is already installed and initialized (`ftg init`).

### 2. Define the catalog

Create the project catalog, register its type, and add the build step that emits the catalog JSON. Keys come from the backend authority; never invent production keys or grants.

### 3. Implement the authority adapter

- **Server (Next.js):** a function that calls the backend's permission endpoint with the existing session and returns a snapshot for the selected company. `@guard/next` validates it and keeps it request-scoped.
- **Client (Next.js and Vite):** a function that fetches the same endpoint for refreshes (`private, no-store`).

### 4. Mount the provider

- **Next.js App Router:** in the root layout (server), get the snapshot with `@guard/next` and pass it to `GuardProvider` in the client providers file. Order: `GuardProvider` → `QueryClientProvider` → `FtgProvider`. Pages still guard their own data with `requirePermission`; the layout alone is never the guard.
- **Next.js Pages Router:** get the snapshot in `getServerSideProps` of protected pages; same provider order in `_app`.
- **Vite:** `GuardProvider` starts in `loading` (everything protected renders denied) and fetches the snapshot client-side. The backend must enforce everything; a Vite app has no server boundary.

### 5. Connect FTG

Run `ftg init --guard` (or add by hand):

- Pass the adapter from `@guard/ftg` to `FtgProvider`.
- Point `ftg.config.ts` at the catalog JSON.
- Optionally set `guard: { strict: true }`.

### 6. Configure conventions

For each named API: the row capabilities location, policy context location, update method, and the `401`/`403`/`409`/`503` mapping. Verify with a recorded response in a contract test.

### 7. Guard the first resource

Pick one vertical slice (the permissions design suggests invoices): run `/guard-resource`, review the declarations, preview each persona, and run the permission test matrix. Then `ftg guard inventory` to plan the rest.

### 8. Verify

`ftg validate`, `ftg doctor`, the persona tests, and a leakage check: denied values absent from HTML, RSC payloads, JSON responses, exports and clipboard.

## Rollout and versioning

| Phase   | Delivers                                                                                    |
| ------- | ------------------------------------------------------------------------------------------- |
| Guard 0.1 | `@guard/core`, `@guard/react`, `@guard/next`; usable in apps without FTG (menus, pages, gates) |
| FTG minor after FTG v0.2 | Permission adapter interface in `data-core`; field and column declarations; denied state; changed-fields writes; conventions additions; `@guard/ftg` |
| Next    | Bulk eligibility, export projection, strict mode, `ftg guard inventory`, persona testing, skills |

- Permission support is a **minor** FTG release: it is opt-in and changes nothing for projects that do not enable it.
- Adding a required member to the adapter interface is **major** for FTG; `@guard/ftg` declares which interface version it implements and the FTG provider checks it in development.
- Guard follows its own semver; renaming or removing an exported contract type is major.

## Rules, governance, open items

### Do

- Enforce every read and write at the authority; treat FTG and Guard decisions as UX.
- Declare permissions in schemas, not in custom components.
- Keep view and edit separate everywhere.
- Test allowed paths as well as denied ones, so a blanket denial is caught too.

### Don't

- Use role names anywhere in feature code or schemas.
- Let a missing adapter, missing capability or unknown key allow access.
- Pass raw API responses to custom cells, slots or drawers.
- Claim a surface is secure because it is hidden.

### Governance

Guard changes and the FTG adapter interface need core maintainer approval. Each project owns its catalog and its backend contract; catalog keys are reviewed with the backend team that enforces them.

### Open items

- [ ] Confirm the npm scope for Guard (an owned scope; the bare name is very likely taken).
- [ ] Agree the OpenAPI extension name for permissions with backend teams.
- [ ] Define the persona fixture format (built from the spec's personas, 01 §6), shared by `@ftg/testing` and Guard's own tests.
- [ ] Decide whether `@guard/react` ships a router-agnostic `GuardLink` only, or thin Next.js and React Router variants.
- [x] Permission spec adopted as written; FTG-side conventions (field paths, create forms, record actions, scope key) defined in this doc.
- [x] Package: Guard, separate packages on npm; FTG integrates through an adapter.
- [x] Strict mode: opt-in per project.
- [x] Details view: denied fields hidden.
- [x] Update method: PATCH recommended; PUT only with `ignoresUnauthorizedFields`.

## Implementation status

Permissions are in the `ftg` package since 0.3.0, and went further in 0.7.0 and 0.14.0. The package follows this doc's rules (deny by default, restrictive combination, adapter boundary, UI only) and differs in where declarations live.

| Topic | In this doc | Built |
| --- | --- | --- |
| Where rules live | `permission` on each surface of each schema | **One access file per entity** (`<entity>.access.ts`, `defineAccess`), applied to every form and table of that entity by name. A rule is written once, and forms and tables are never edited. |
| Adapter | `useEvaluate(req)`, `useStatus()`, `scopeKey()`, `onContextChange`, `catalogKeys` | `useStatus()` and `useCheck()` (a key → boolean function); ftg evaluates `all` / `any` itself. `createPermissionStore()` covers keys fetched per user. |
| Key catalog | Catalog JSON from Guard | Optional `registry.permissionKeys` in `ftg.config.ts`, checked by `ftg validate`. |
| CLI | `ftg init --guard`, `ftg guard inventory`, `ftg doctor` | `ftg access set / remove / list / sync`, and since 0.14.0 `ftg access inventory` (every surface with its requirement or its open/public status) and `ftg doctor` (which also checks that the access index is imported by the app). |
| Field, column, action, export, form/table view | As specified | Built: hidden / read-only fields, removed columns and filters, "—" cells for record-scoped fields (exports too), row actions with `recordAction`, table tools, `deniedFallback`. |
| Record capabilities | `capabilities` on the row | Built: `update`, `fields.<name>.view / .update`, action booleans; `capabilitiesPath` moves it. |
| Writes | Changed fields only; PATCH recommended | **Built in ftg 0.7.0.** An endpoint marked `partial` (set for PATCH by the generator) sends only the fields that differ from the loaded record, plus `alwaysSend` (the version). Changes are found by comparing with the record's form values, not react-hook-form's dirty state, so typing the old value back is not a change. A PUT sends the whole record; `ftg validate` warns (`ACCESS_FULL_UPDATE`) when it meets limited fields unless the api file sets `ignoresUnauthorizedFields: true`. This is per endpoint in the feature's api file, not an `update` setting per API in the conventions. |
| Sections, tabs, slots, details view | Own declarations | **Built in 0.14.0** in the entity's access file: `sections` (by section id, for every form or one) and `slots` (the named row details of a table). A hidden section is not drawn in a grid, tabs or a wizard, and its fields are neither validated nor sent. |
| Scope key, cache clearing on context change | Specified | **Built in 0.14.0.** The adapter's optional `useScope()` (the store's `set(keys, scope)` / `setScope`) is part of every table query key. On a change, queries of the old scope are cancelled and removed, tables start over (selection, drafts, what is open), and forms read their record again and drop what was typed. Late responses belong to the removed queries. Not built: policy revisions. |
| Strict mode | `guard: { strict: true }`; `public: true` per surface | **Built in 0.14.0** as `access: { strict: true }` in `ftg.config.ts`. `ftg validate` fails (`ACCESS_UNDECLARED`) for a form, table or action with no rule that is not covered by the entity's `view` and not listed in the access file's `public`. |
| Permission keys as template parameters | Specified | Not needed: rules live in the entity's access file, not on a form or table, so a template carries none. A rule for a section applies to every form whose template has that section id. |
| `denyMode: "disable"`, proposed keys in `source.json` | Specified | Not built. |
