# Forms

## Files of one form

```
src/entities/user/model/user.model.gen.ts     the entity's fields, from the spec. Never edit
src/entities/user/model/user.model.ts         extendModel(userModelGen, { … })    your overrides
src/features/create-user/
  api/create-user.api.gen.ts                  endpoint, request fields, transforms. Never edit
  api/create-user.api.ts                      extendOperation(createUserApiGen, { … })
  model/create-user.form.ts                   defineForm({ … })   the schema. Edit this
  ui/create-user-form.tsx                     <CreateUserForm>    thin wrapper around <FtgForm>
  ui/create-user-form.test.tsx                generated test. Extend it
  index.ts
```

Which file to edit:

| To change | Edit |
| --- | --- |
| Order, sections, layout, labels, placeholders, help text, widget, column span, conditional rules | `model/<feature>.form.ts` |
| A constraint the spec has wrong or lacks (max length, required), a transform | `api/<feature>.api.ts` (per request field) or `<entity>.model.ts` (entity-wide) |
| Something around the form (a heading, a cancel button, what happens after saving) | `ui/<feature>-form.tsx` or the page |
| Fields the API takes | The spec, then generate again. Never the `.gen.ts` |

## The form schema

```ts
export const createUserForm = defineForm({
  format: 1,
  id: "user.create",
  model: userModel,
  operation: createUserApi,
  layout: { type: "grid", columns: 2, preset: "two-column" },       // type: "grid" | "tabs" | "wizard"
  sections: [
    {
      id: "main",
      title: { key: "user.create.section.main", default: "Main information" },
      fields: [
        { name: "firstName", widget: "text", label: { key: "user.field.firstName", default: "First name" } },
        { name: "status", widget: "radio", label: …, choices: [{ value: "active", label: … }] },
        { name: "countryId", widget: "select", label: …, dataSource: "country.options" },
        { name: "notes", widget: "textarea", label: …, span: 2, help: { key: "…", default: "Shown on the invoice." } },
      ],
    },
  ],
  rules: [],
  submit: { label: { key: "user.create.submit", default: "Create user" } },
});
```

- `name` must be a field of the operation's request body. A field left out of `sections` is not shown and not sent.
- Labels are messages. When you add or change one, add its key to `src/messages/<defaultLocale>.json` too, or `ftg validate` warns (`MESSAGE_MISSING`).
- Layout presets for `--layout`: `single`, `two-column`, `sections`, `tabs`, `wizard`. A wizard validates each step before moving on.

## Widgets

`text`, `email`, `password`, `phone`, `textarea`, `number`, `money`, `select`, `radio`, `switch`, `date`, `datetime`, `hidden`, `line-items`.

The generator picks one per field from its type and format. To use another, change `widget` in the form file. A project widget is a component taking `WidgetProps` (from `ftg/form`), exported from `src/ftg/registry/index.ts`, passed to `<FtgProvider widgets>`, and listed under `registry.widgets` in `ftg.config.ts`.

`hidden` fields are not drawn but are part of the request (a `version`, an ID). Do not remove them.

## Conditional fields

```ts
rules: [
  { field: "companyName", visibleWhen: { field: "type", op: "eq", value: "company" } },
  { field: "taxId", requiredWhen: { field: "type", op: "eq", value: "company" } },
  { field: "discount", disabledWhen: { field: "status", op: "in", value: ["paid", "cancelled"] } },
],
```

Operators: `eq`, `neq`, `gt`, `lt`, `in`, `empty`, `notEmpty`, combined with `{ and: [...] }` / `{ or: [...] }`. A hidden field is not validated and not sent. There is no expression language; anything beyond this is a custom widget.

## Lines in a form (`line-items`)

A request field that is a list of objects (invoice lines, order items) is generated as a grid:

```ts
{
  name: "lines", widget: "line-items", label: …, span: 2,
  columns: [
    { name: "description", widget: "text", label: … },
    { name: "quantity", widget: "number", label: … },
    { name: "unitPrice", widget: "money", label: … },
    { name: "lineTotal", widget: "number", label: …, compute: { kind: "product", of: ["quantity", "unitPrice"] }, aggregate: "sum" },
  ],
}
```

- A column is a field view of one field of a line. `compute` (`product` or `sum` of other columns) makes it read-only; it is sent only when the API has a field of that name.
- `aggregate` (`sum`, `avg`, `min`, `max`, `count`) puts a total under the column.
- Errors show on their own cell, after the first submit.

## Edit forms

- A form from `PUT` or `PATCH` takes `params={{ id }}` and loads its record through the paired `GET`, or takes the record as `initial={record}`. One of the two is required.
- **`PUT` sends every field. `PATCH` sends only what the user changed**, plus `alwaysSend` (the `version`). With nothing changed, no request is made. This is `partial: true` in the api file; it can be overridden there: `extendOperation(gen, { partial: true, alwaysSend: ["version"] })`.
- A stale `version` answered with 409 shows "Someone else changed this record."

## `<FtgForm>` props (the generated component passes them through)

| Prop | Meaning |
| --- | --- |
| `params` | Path parameters of the endpoint, for example `{ id }` |
| `initial` | The record to edit, in the shape the API returns it |
| `onSuccess(result, payload)` | After a successful save: navigate, toast, invalidate queries |
| `onSubmit(payload)` | Replaces the built-in request. Throw `FtgSubmitError(status, body)` to put server errors on fields |
| `onCancel` | Shows a Cancel button |
| `deniedFallback` | Shown when the user may not use the form |
| `className` | On the `<form>` |

Server validation errors land on their fields by the API's conventions (see [wiring.md](wiring.md)); do not map them by hand in `onSuccess` or a catch block.

## Common requests

- **"Add a field"**: it must exist in the spec for that operation. Update the spec, generate again (`--on-conflict keep` if the form was edited, then add the field view to the form file by hand; `new` to compare with a fresh version).
- **"Make this a dropdown from the API"**: `widget: "select"`, `dataSource: "<name>"`, and register the loader ([wiring.md](wiring.md)).
- **"Two columns / tabs / steps"**: change `layout` in the form file, or generate with `--layout`.
- **"Validate X"**: constraints come from the model. Add them in `<feature>.api.ts` (`fields: { phone: { pattern: "^\\+?[0-9]{7,15}$" } }`). Do not validate inside a widget or in `onSubmit`.
- **"Prefill a create form"**: pass `initial` with the values to start from.
