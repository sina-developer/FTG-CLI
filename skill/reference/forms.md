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

A form file that calls `fromTemplate(` instead of `defineForm(` is on a template: it lists its `fields` (edit labels, widgets and choices there), and its layout, sections and rules come from the template. See [templates.md](templates.md) before changing how it is arranged.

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

The generator picks one per field from its type, format, name and what it is a list of. To use another, change `widget` in the form file; "by name only" ones are never picked for you.

| Widget | What it is for | Picked for | `options` |
| --- | --- | --- | --- |
| `text` | One line of text | any text field with nothing more specific |  |
| `email` | Email address | `format: email` |  |
| `password` | Password | `format: password` |  |
| `phone` | Phone number; Persian and Arabic digits are normalized | name has phone, mobile or ends in tel |  |
| `textarea` | Long text | text longer than 255 characters |  |
| `url` | Web address | `format: uri` |  |
| `slug` | Address-safe name: lower case, dashes for spaces | field named `slug` or ending in `Slug` |  |
| `masked` | Text typed into a fixed pattern (card number, postal code) | by name only | `mask` (required): `#` digit, `A` letter, `*` either. `send: "masked"` keeps the pattern in what is sent |
| `otp` | A short code, one character per box | name has otp, verificationCode or oneTime | `length`, `kind: "any"` (digits only otherwise) |
| `color` | A colour as `#rrggbb` | `format: color`, or a name ending in color with a length of 7 |  |
| `number` | Integer or decimal | integer or number |  |
| `money` | Amount with its currency | `x-money` |  |
| `percent` | Number with a % sign; a field that allows nothing above 1 is typed as a percentage and sent as a fraction | number whose name has percent |  |
| `stepper` | Number with minus and plus buttons | by name only | `step` |
| `slider` | Number picked by dragging, between the field's minimum and maximum | by name only | `min`, `max`, `step` |
| `rating` | Whole number given as stars | integer named `rating` or `stars` with a maximum of at most 10 | `max` |
| `switch` | On/off | boolean |  |
| `radio` | One of a few choices | enum with up to five values |  |
| `segmented` | One of a few choices, as a row of joined buttons | by name only |  |
| `select` | One choice from a dropdown | enum with more than five values; a relation (`countryId`) |  |
| `tree-select` | One choice from a hierarchy; the data source returns each option with its `parent` | by name only | `leavesOnly` |
| `checkbox-group` | Several of a few choices | list of an enum with up to five values |  |
| `multi-select` | Several choices as chips with a dropdown to add more | list of a longer enum; a list of related IDs (`roleIds`) |  |
| `transfer-list` | Several choices in two lists, available and chosen | by name only |  |
| `tags` | Free values typed one at a time | list of text or numbers |  |
| `date` | Calendar day (Gregorian), sent as `YYYY-MM-DD` | `format: date` |  |
| `jalali-date` | Calendar day typed and picked in the Persian calendar, sent as a Gregorian `YYYY-MM-DD` | by name, or for every date field with `defaultWidgets` |  |
| `datetime` | Instant, typed in local time, sent as UTC | `format: date-time` |  |
| `time` | Time of day, `HH:mm` | `format: time` |  |
| `month` | A month of a year, `YYYY-MM` | `format: month` |  |
| `duration` | Hours and minutes; sent as ISO 8601 (`PT1H30M`) for text, as a number for a number field | `format: duration`; number whose name has duration | `unit`: `minutes`, `seconds` or `hours` |
| `line-items` | A list of objects as a grid of lines, with computed columns and totals | list of objects |  |
| `repeater` | A list of objects as cards, one small form per item | by name only (same `columns` as line-items) |  |
| `key-value` | Free pairs of a name and a value | object with `additionalProperties` |  |
| `group` | An object with fields of its own (an address), as a small form inside the form | object with fields | same `columns` as line-items |
| `lookup` | One record chosen by searching: a box that asks the API as you type | a reference whose list is paged and has a search parameter |  |
| `record-picker` | One record chosen in a dialog with a search box and a second line per record | by name only |  |
| `date-range` | Two days as one control. Sits on the first day; the last day keeps a `hidden` view | by name only | `end` (the field of the last day, required) |
| `file` | A file, chosen or dropped | `format: binary`, or a field with `x-file` | `accept`, `maxSize` (bytes), `upload` (an uploader's name) |
| `image` | A picture, shown small beside its name | a file field named like a picture (`avatar`, `logo`) or that accepts only images | as `file` |
| `hidden` | Kept and sent, never drawn (a version, an ID) | read-only fields, `version` |  |

- Widget options go in the field view: `{ name: "card", widget: "masked", options: { mask: "####-####" }, … }`.
- A widget only holds the kinds of field it is made for. After changing one, run `ftg validate --json`: `WIDGET_TYPE_MISMATCH` (its `fix` lists widgets that fit) and `WIDGET_OPTION_MISSING` are errors.
- To change what the generator picks everywhere, set `defaultWidgets` in `ftg.config.ts` (`{ date: "jalali-date" }`) and generate; do not edit every form.
- `multi-select`, `transfer-list`, `tree-select` and `select` on a relation need their data source ([wiring.md](wiring.md)): generated when the spec lists those records, registered by hand otherwise. Its name is the field without `Id`/`Ids` plus `.options`. `tree-select` options carry `parent`.
- A long text with a format (`format: uri`, `maxLength: 500`) keeps the input of its format; only plain text over 255 characters becomes a `textarea`.
- `lookup` is picked when the reference's list endpoint is paged and searchable; do not swap it for `select` on a long list. `record-picker` is the same data in a dialog (by name).
- `file` / `image`: on a `binary` field the form is sent as form data (`operation.encoding: "multipart"`, the API client must pass a `FormData` body through). On any other field set `options.upload` to an uploader's name and register it ([wiring.md](wiring.md)).
- `date-range`: two edits in the form file. First day: `widget: "date-range", options: { end: "<last day field>" }`. Last day: `widget: "hidden"` (keep the view, or the field is not sent).
- `group` takes `columns` like `line-items`: one view per field of the object.
- `dependsOn: ["countryId"]` on a field reloads its data source when that field changes (the loader gets `values`) and clears a choice that is no longer offered. The generator writes it from `x-depends-on` in the spec.
- `repeater` takes the same `columns` as `line-items`: to turn a grid into cards, change only `widget`.

To look at every widget before choosing, `ftg preview --inputs` opens a page with all of them, live ([cli.md](cli.md)).

A different widget for one field: change `widget` in the form file. A project widget is a component taking `WidgetProps` (from `ftg/form`), exported from `src/ftg/registry/index.ts`, passed to `<FtgProvider widgets>`, and listed under `registry.widgets` in `ftg.config.ts`.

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
- Rules per line go on the column: `visibleWhen`, `disabledWhen`, `requiredWhen`, with conditions that read fields of the same line (`{ field: "kind", op: "eq", value: "other" }`). A hidden cell is neither checked nor sent.
- `options: { reorder: true }` on the field lets the user move lines up and down.
- A list inside a line: the outer list is a `repeater`, and the inner list's column has `columns` of its own.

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
| `warnOnLeave` | Makes the browser ask before the page is closed or reloaded with something typed and not saved |
| `onCancel` | Shows a Cancel button |
| `deniedFallback` | Shown when the user may not use the form |
| `className` | On the `<form>` |

Server validation errors land on their fields by the API's conventions (see [wiring.md](wiring.md)); do not map them by hand in `onSuccess` or a catch block.

## Common requests

- **"Add a field"**: it must exist in the spec for that operation. Update the spec, generate again (`--on-conflict keep` if the form was edited, then add the field view to the form file by hand; `new` to compare with a fresh version).
- **"Use the Persian calendar"**: `widget: "jalali-date"` on the field, or `defaultWidgets: { date: "jalali-date" }` in `ftg.config.ts` for every form generated from then on. The value sent stays a Gregorian `YYYY-MM-DD`.
- **"Let the user pick several"**: the field must be a list in the spec. A short enum gets `checkbox-group`, a long one or a list of IDs `multi-select`; `transfer-list` by name.
- **"Let the user upload a file / a picture"**: the field must be `format: binary` in a `multipart/form-data` endpoint, or keep an ID/URL with an uploader (`widget: "file"` or `"image"`, `options: { upload: "files" }`).
- **"One control for from/to dates"**: `date-range` on the first day with `options.end`, `hidden` on the last day.
- **"The dropdown has thousands of entries"**: `widget: "lookup"` (or `record-picker`); the data source receives `search`.
- **"Make this a dropdown from the API"**: `widget: "select"`, `dataSource: "<name>"`, and register the loader ([wiring.md](wiring.md)).
- **"Show me the inputs" / "which input should I use?"**: `ftg preview --inputs`. For a page inside the app, render `<FtgGallery />` from `ftg/gallery` inside the provider ([wiring.md](wiring.md)).
- **"Two columns / tabs / steps"**: change `layout` in the form file, or generate with `--layout`.
- **"Validate X"**: constraints come from the model. Add them in `<feature>.api.ts` (`fields: { phone: { pattern: "^\\+?[0-9]{7,15}$" } }`). Do not validate inside a widget or in `onSubmit`.
- **"Prefill a create form"**: pass `initial` with the values to start from.
