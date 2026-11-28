# Wiring ftg into an app

## Once per app

```tsx
"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";        // or react-router, react; match the app's router
import { FtgProvider } from "ftg/form";
import { ui } from "@/ftg/ftg.ui";
import { dataSources, widgets } from "@/ftg/registry";

const queryClient = new QueryClient();

export function Providers({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  return (
    <QueryClientProvider client={queryClient}>
      <NuqsAdapter>
        <FtgProvider ui={ui} apis={{ core }} dataSources={dataSources} widgets={widgets} navigate={(href) => router.push(href)}>
          {children}
        </FtgProvider>
      </NuqsAdapter>
    </QueryClientProvider>
  );
}
```

- Forms need only `FtgProvider`. Tables also need `QueryClientProvider` and, unless every table is rendered with `urlState={false}`, a nuqs adapter.
- If the app already has a `QueryClientProvider` or a nuqs adapter, reuse it. Do not add a second one.
- `ftg/form` and `ftg/table` are client modules. In Next.js App Router the file that renders them is a Client Component or is rendered inside one.
- Next.js edit page: read `params` in the page (a Server Component) and pass `params={{ id }}` to the form. When `next.config` has `cacheComponents: true`, do the `await params` in a child component under `<Suspense>`, wrap tables in `<Suspense>` too (they read the URL), and never add `export const dynamic` to a route handler. The README section "Next.js" has the code.

## The API client

One entry of `apis` per named API in `ftg.config.ts`. The name must match `operation.api` / `query.api` in the schemas (default `core`).

```ts
import type { ApiClient } from "ftg/form";
import conventions from "@/ftg/apis/core/conventions";

export const core: ApiClient = {
  conventions,
  request: async ({ method, path, body }) => {
    // `body` is a FormData for a form with files (operation.encoding "multipart"): pass it on as it is, without a JSON content type.
    const response = await http(path, { method, body });        // the project's own fetch wrapper: base URL, auth, headers
    return { status: response.status, data: await response.json().catch(() => null) };
  },
};
```

- Return the status and the parsed body for every response, including 4xx. Do not throw on a validation error: the engine reads the status and puts the messages on the fields.
- `conventions` tells the engine where field errors are in an error body (`errorsPath`, `fieldKey`, `messageKey`). Edit `src/ftg/apis/<api>/conventions.ts` when the backend's shape differs; do not reshape errors in `request`.

## Provider props

| Prop | What it is | Named from a schema as |
| --- | --- | --- |
| `ui` | The UI kit, from `src/ftg/ftg.ui.ts` | — |
| `apis` | API clients by name | `operation.api`, `query.api` |
| `options` | Choices ftg loads by itself, from `src/ftg/options.gen.ts` | `dataSource: "country.options"` on a field or filter |
| `dataSources` | Option loaders the project wrote; one of the same name replaces a generated one | `dataSource: "country.options"` on a field |
| `uploaders` | Functions that send a file and return what to store | `options: { upload: "files" }` on a `file` or `image` field |
| `widgets` | Project inputs | `widget: "my-widget"` |
| `cells` | Project table cells | `cell: "my-cell"` |
| `tableFeatures` | Project toolbar items and footers | `{ name: "my-feature" }` in `features` |
| `actions` | Handlers of custom row actions | `{ id: "approve", kind: "custom" }` in `rowActions` |
| `rowDetails` | Components drawn under an opened row | `options: { slot: "user.history" }` on `row-expand` |
| `transforms` | Project value transforms | `{ kind: "my-transform" }` in `toForm` / `toWrite` |
| `access`, `permissions` | Access rules and the user's keys | see [permissions.md](permissions.md) |
| `navigate` | The router's push, for row actions that open a page | — |
| `locale`, `messages`, `useTranslate` | Translations | message keys |

A project name never replaces a built-in one. Whatever a schema names must also be listed under `registry` in `ftg.config.ts` (`widgets`, `dataSources`, `transforms`, `cells`, `tableFeatures`, `actions`), or `ftg validate` reports it as unknown or unregistered.

## Data sources

A field or filter that points at another record (`countryId`, `tagIds`) is generated with `dataSource: "country.options"`: the name without `Id` or `Ids`, then `.options`.

When the spec has a list of those records (`GET /countries`, rows with `id` and `name`), the generation writes the loader itself: `entities/country/api/country.options.gen.ts` and the list `src/ftg/options.gen.ts`. Pass the list once and do nothing else:

```tsx
import { options } from "@/ftg/options.gen";
<FtgProvider ui={ui} apis={{ core }} options={options}>
```

The result of the generation says which were written (`dataSources.generated`) and which are left (`dataSources.toRegister`, with the lines to paste in the `DATA_SOURCES_TO_REGISTER` warning). For those, and to replace a generated one (a long list that needs searching, extra filtering), register a loader under that name:

```ts
// src/ftg/registry/index.ts
export const dataSources: Record<string, DataSource> = {
  "country.options": async () => (await api.listCountries()).map((country) => ({ value: country.id, label: country.name })),
};
```

Then add `"country.options"` to `registry.dataSources` in `ftg.config.ts`. A loader returns `{ value: string, label: string }[]` and receives `{ field, values }`, so it can depend on other fields of the form (`dependsOn` on the field view reloads it).

A loader also receives `search` when its field is a `lookup` or a `record-picker`: return what matches the typed text. A loader that ignores it still works; the list it returns is narrowed in the browser. A generated loader sends the text through the endpoint's search parameter.

## Uploaders

```tsx
<FtgProvider
  uploaders={{
    files: async (file) => {
      const { id, url } = await api.upload(file);   // your storage or upload endpoint
      return { value: url, name: file.name };       // `value` is what the field stores and the form sends
    },
  }}
>
```

Used by `file` and `image` fields that are not `binary` in the API ("upload first"). List the names under `registry.uploaders` in `ftg.config.ts`; `ftg validate` warns with `UPLOADER_UNREGISTERED` otherwise and fails with `FILE_NEEDS_UPLOADER` when such a field names none.

## Row actions

```ts
// in the table file
rowActions: [{ id: "approve", label: { key: "invoice.action.approve", default: "Approve" }, kind: "custom", bulk: true, confirm: { title: { key: "…", default: "Approve this invoice?" } } }],
```

```tsx
<FtgProvider actions={{ approve: async (rows) => { await api.approve(rows.map((row) => row.id)); } }} …>
```

The handler gets the rows the action applies to. The list is loaded again when it resolves; if it throws, the table says the action failed. Add `"approve"` to `registry.actions`.

## Translations

Every label is a message `{ key, default }`. Lookup order: the project's translator (`useTranslate`) → `messages` → ftg's built-in text → the schema's `default`. Generated keys are added to `src/messages/<defaultLocale>.json`; existing texts are never changed. To hook an i18n library:

```tsx
<FtgProvider locale={locale} useTranslate={() => { const t = useTranslations(); return (key, params) => (t.has(key) ? t(key, params) : undefined); }} …>
```

Return `undefined` for a key the library does not have, so the engine can fall back.

## Styles

```css
@import "tailwindcss";
@import "ftg/styles.css";
```

Tailwind v4. The second line lets Tailwind see the classes the engines use. Without it forms and tables render unstyled.

## A monorepo with a shared package

When `paths.entity` in `ftg.config.ts` points outside the app (`../../packages/domain/src/entities/{entity}`), `imports` maps that folder to the name it is imported by (`{ "../../packages/domain/src": "@acme/domain" }`). Generated files then import entities as `@acme/domain/entities/…`. Do not rewrite those imports to relative paths, and do not move entities back into the app.

## The input gallery

```tsx
import { FtgGallery } from "ftg/gallery";

<FtgProvider ui={ui} widgets={widgets}>
  <FtgGallery stories={ownStories} />
</FtgProvider>
```

A development page: every input type, live, with the kit and the widgets of the provider around it. Project widgets come first; each needs an entry in `stories` (`{ id, widget, fields: [{ name, label, field, sample? }] }`, plain data) or it is shown on a text field. Keep it out of what end users reach. Without a page of its own, `ftg preview --inputs` shows the built-ins.

## Dependencies

`react-hook-form` for forms; `@tanstack/react-table`, `@tanstack/react-query` and `nuqs` for tables. `ftg generate table` warns with the exact install command when they are missing (`TABLE_DEPS_MISSING`).

## Tests

Generated tests use `ftg/testing`: `testUi` (a kit of native elements), `createTestApi(baseUrl, conventions)`, `fillForm`, `submitForm`, `getField`, `fieldError`, `invalidFields`, `flatLayout`, and `createSampleApi(tables)` (a stand-in backend). Extend the generated file rather than writing a new harness.
