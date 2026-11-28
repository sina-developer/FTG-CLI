# OpenAPI Rules for Backend Teams

Nov 26, 2026 · Audience: backend teams whose APIs feed FTG generation

## Why this exists

The front end generates forms, tables, validation, API calls and tests directly from your OpenAPI file (`ftg create`, `ftg generate`, see [forms-tables-system.md](forms-tables-system.md)). Whatever the spec says becomes the UI: a missing `required` becomes an optional field, a missing `format: date` becomes a text box, an inline schema becomes a type nobody can name. A clean spec means screens appear in minutes; a loose one means hand fixes on every regeneration.

These rules are written so a linter can check almost all of them. The ruleset at the end runs in your CI, so a spec that breaks them never reaches the front end.

## 1. File

| Rule | Detail |
| --- | --- |
| Version | OpenAPI **3.1** preferred, **3.0.3** accepted. No Swagger 2.0. |
| Format | JSON or YAML, UTF-8. |
| One file | Bundled into a single file. Every `$ref` points inside the file (`#/components/...`); no references to other files or URLs. |
| Location | Served at a stable URL per environment (for example `/openapi.json`) **and** published as a build artifact on every release. |
| `info.version` | Semver of the API. Bump it on every change to the spec. |
| Valid | Passes the linter (section 12) with zero errors. |

Most frameworks generate the spec from code (springdoc, drf-spectacular, NestJS Swagger, FastAPI). That is fine and preferred; these rules then apply to the generator's configuration and annotations.

## 2. Resources and paths

- One resource = one collection path and one item path:

  | Purpose | Method + path |
  | --- | --- |
  | List | `GET /users` |
  | Create | `POST /users` |
  | Read one | `GET /users/{id}` |
  | Replace | `PUT /users/{id}` |
  | Partial update | `PATCH /users/{id}` (only if supported; sends changed fields only) |
  | Delete | `DELETE /users/{id}` |
  | Action | `POST /users/{id}/deactivate` |

- Every path parameter is declared with a schema (`type`, `format`).
- An edit endpoint (`PUT`/`PATCH /x/{id}`) always has a matching `GET /x/{id}`. The edit form loads its values from it.

## 3. Operations

| Rule | Example |
| --- | --- |
| Every operation has an `operationId`, unique and stable (never renamed casually; renaming breaks generated code) | |
| `operationId` is camelCase `<verb><Resource>` | `listUsers`, `getUser`, `createUser`, `updateUser`, `patchUser`, `deleteUser`, `deactivateUser` |
| Exactly **one tag** per operation, the resource name in PascalCase singular | `tags: [User]` |
| A short `summary` | `Create a user` |
| Removed operations are first marked `deprecated: true` for at least one release | |

The tag groups endpoints in the CLI picker; the `operationId` names the generated files and functions.

## 4. Schemas

**Every request body and response body is a named schema in `components/schemas`.** No inline objects in operations.

Naming, per resource:

| Schema | Used for | Example |
| --- | --- | --- |
| `<Resource>` | Read shape: what GET returns | `User` |
| `<Resource>Create` | Body of `POST` | `UserCreate` |
| `<Resource>Update` | Body of `PUT` | `UserUpdate` |
| `<Resource>Patch` | Body of `PATCH` (all fields optional) | `UserPatch` |
| `<Resource>Page` | List response | `UserPage` |
| `<Resource>Ref` | Small embedded reference (`id` + display name) | `CountryRef` |

Keep read and write schemas separate even when they look identical today. If you use one schema for both, mark server-owned fields `readOnly: true` (`id`, `createdAt`, `updatedAt`, `version`) and secret inputs `writeOnly: true` (`password`).

## 5. Fields

- **Every property has a `type`** (or a `$ref`).
- **`required` is accurate.** It lists every field the client must send (write schemas) or that is always present (read schemas). This is the single most important rule: it decides which form fields are required.
- **Optional and nullable mean different things.** Optional = may be left out. Nullable = may be sent or returned as `null` (for example, to clear a value). Declare nullability explicitly:
  - 3.1: `type: [string, "null"]`
  - 3.0: `nullable: true`
- **Constraints are declared, not only enforced in code:** `minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, `minItems`, `maxItems`. They become client-side validation.
- `pattern` uses plain regex syntax that also works in JavaScript (no lookbehind, no possessive quantifiers).
- Write objects set `additionalProperties: false`.
- **A map** (free pairs such as labels or metadata) is the one exception: declare it as its own property, `type: object` with `additionalProperties` saying what each value is (`{ type: string }`), and no `properties`.
- **A list of plain values** says what it is a list of: `items` with an enum for a fixed set of choices, `items: { type: string }` for free values. `minItems` and `maxItems` become limits in the form.
- Field names are camelCase and the same in read and write shapes.
- Add `title` (short human label) and `description` where useful. `title` becomes the default form label and table header.
- Add `example` values. They become test data and preview data.

## 6. Formats

| Data | Declare as | Never |
| --- | --- | --- |
| Calendar day (birthday, due date) | `type: string, format: date` (`2026-11-26`) | A `date-time` at midnight |
| Instant (created, logged in) | `type: string, format: date-time`, UTC, ISO 8601 | Local time without offset |
| ID | `type: string, format: uuid`, or `type: integer, format: int64` | Untyped |
| Email / URL | `format: email` / `format: uri` | Plain string |
| Time of day | `type: string, format: time` (`10:30` or `10:30:00`) | A `date-time` with a dummy date |
| Month of a year (a billing period) | `type: string, format: month` (`2026-03`) | Two separate numbers |
| Length of time | `type: string, format: duration` (ISO 8601, `PT1H30M`), or an integer whose name says the unit (`durationMinutes`, `durationSeconds`) | A number with no unit in its name |
| Share or percentage | `type: number` named `…Percent`, either 0 to 100, or 0 to 1 with `maximum: 1` | A text with a `%` in it |
| Colour | `type: string, format: color` (`#rrggbb`) | A colour name |
| Integer | `format: int32` or `int64` | `type: number` for integers |
| Money | Integer in minor units (`int64`) + `x-money` (section 11), or a decimal string | Floating-point `number` |
| File | See section 9 | Base64 strings in JSON |

**Naming backs the format up:** fields ending in `At` are `date-time` (`createdAt`); fields ending in `Date` or `On` are `date` (`birthDate`, `dueOn`). The linter checks this.

## 7. Enums

- String enums with stable, lowercase or snake_case values: `active`, `suspended`, `archived`.
- Every enum used in more than one place is its own named schema (`UserStatus`).
- Never change the meaning of an existing value. Adding a value is non-breaking; removing or renaming one is breaking.
- Optional display labels through `x-enum-labels` (section 11).

## 8. Relations

Write shapes send IDs; read shapes return a small reference. **The names must pair:** `<name>Id` in the write shape, `<name>` in the read shape.

```yaml
UserCreate:
  properties:
    countryId: { type: string, format: uuid }     # write: ID only
User:
  properties:
    country: { $ref: '#/components/schemas/CountryRef' }   # read: id + name
```

The generator pairs `countryId` ↔ `country` by name. Any other naming forces a hand-written mapping.

**Several of them** pair the same way, in the plural: `<name>Ids` in the write shape, a list of references named `<name>s` in the read shape.

```yaml
UserCreate:
  properties:
    roleIds: { type: array, items: { type: integer } }      # write: IDs only
User:
  properties:
    roles: { type: array, items: { $ref: '#/components/schemas/RoleRef' } }   # read: id + name each
```

When the choices of one field depend on another (the cities of a country), say so with `x-depends-on` (section 11) and let the list endpoint filter by the parent (`GET /cities?countryId=…`).

Every referenced resource used in a dropdown has a list endpoint (`GET /countries`), so the form can load the options. Name it after the reference and it is found by itself: for `countryId` the generator looks for a `GET` on a collection called `countries` (the plural of the name; no path parameters), whose rows have an `id` and a `name` (or `title`, `label`, `code`), and writes the code that loads the choices. A reference with no such endpoint (`reviewerId` with no `GET /reviewers`) is left for the front end to load by hand.

**Filters pair the same way.** A list's query parameter named `<name>Id` beside the reference `<name>` on its rows (`GET /posts?categoryId=…` with `category` on a post), or beside a list of references (`tagId` with `tags`), becomes a dropdown of names in the table, loaded from the same endpoint. Under any other name it is a text box for an ID.

## 9. File uploads

Pick **one** style per API and use it everywhere:

- **With the form:** `multipart/form-data` body; file fields are `type: string, format: binary` (3.1 may use `contentMediaType`).
- **Upload first:** `POST /files` returns `{ id }`; the form then sends `fileId`.

Declare allowed types and the maximum size with `x-file` (section 11). In the upload-first style, put `x-file` on the field that keeps the ID or the address too (`avatarId`, `contractUrl`): it is what says the value stands for a file, so the form gets a file input and not a text box.

A list that can be long gets a search box in forms when its endpoint both pages and takes a search parameter (`q`, `search`, `query`, `keyword` or `term`). Without the search parameter only the first page can be offered.

## 10. Lists, errors, concurrency

**Lists.** One pagination, sorting and filtering style for the whole API. The style itself is your choice (page/size, offset/limit, cursor; Spring, DRF, JSON:API style); consistency is the rule.

- Every list endpoint declares its query parameters with schemas.
- Sortable fields are listed as an `enum` on the sort parameter.
- Filter parameters are typed (enum filters use the enum schema).
- Every list response uses the same envelope (`<Resource>Page`) with the rows and the total or next cursor in the same place.
- **Totals over the whole list** go in the envelope too, as an object named `totals` with one number per field (`totals: { amount: 91250 }`). A paged table can then show a real total; without it only the page on screen can be added up.
- **A tree that is too big to return at once:** return the top-level rows from the list, and the rows under one row from `GET /<resources>/{id}/children`. A field that says whether a row has any (`hasChildren`, or a `childCount`) lets the table show an arrow only where there is something to open.
- **Saving many rows at once:** a `PATCH` (or `PUT`) on the list's own path whose body is a list of rows, each with its `id` and the fields to change, bare or under one key (`{ items: [...] }`). Take all of them or none, and report errors with the row's position in the path (`items[2].price`). Tables then save a batch in one request.

**Validation errors.** One error schema for every `400`/`422` response, with field paths that match the request body:

```yaml
ValidationError:
  type: object
  required: [message, errors]
  properties:
    message: { type: string }
    errors:
      type: array
      items:
        type: object
        required: [field, message]
        properties:
          field:   { type: string, example: "address.city" }   # dot path; arrays as "items.2.name"
          code:    { type: string, example: "too_long" }
          message: { type: string }
```

Every `POST`, `PUT` and `PATCH` documents its validation error response with this schema. The form uses it to put messages on the right fields.

**Concurrency.** Editable resources carry a `version` field (or use `ETag` / `If-Match`). A stale update returns `409` (or `412` with `If-Match`) and is documented.

**Other responses.** Document `401`, `403`, `404` where they apply. Declare `securitySchemes` and apply them; no real tokens in examples.

## 11. Extensions (optional hints)

Use these only where plain OpenAPI cannot say it. They describe data, never UI.

| Extension | On | Example |
| --- | --- | --- |
| `x-money` | Money field | `x-money: { unit: minor, currency: IRR }` or `{ unit: minor, currencyField: currency }` |
| `x-enum-labels` | Enum schema | `x-enum-labels: { active: Active, suspended: Suspended }` |
| `x-depends-on` | Field whose choices depend on other fields of the same body | `x-depends-on: [countryId]` on `cityId` |
| `x-options-from` | Field that points at records its name does not say (`accountManagerId` for a user): the operationId of their list | `x-options-from: listUsers` on `accountManagerId` |
| `x-file` | File field | `x-file: { accept: [image/png, application/pdf], maxBytes: 5242880 }` |

Do not add widget, layout or color hints (`x-widget: radio`). The front end decides how things look.

## 12. Avoid

| Avoid | Why | Instead |
| --- | --- | --- |
| `oneOf` / `anyOf` in request bodies | A form cannot know which fields to show | Separate endpoints, or `oneOf` with a `discriminator` + `mapping` |
| Free-form objects (`additionalProperties: true`, `type: object` without properties) | Nothing to generate | Define the properties |
| Inline schemas in operations | Generated types get random names | Named components |
| References between schemas that loop back on themselves (`Category.parent: Category`) in write bodies | Infinite forms | Send `parentId` |
| Untyped arrays (`type: array` without `items`) | Unknown element type | Always set `items` |
| Same name, different shape across operations | Two different types with one name | One schema per shape |
| Changing an endpoint without bumping `info.version` | Front end cannot detect drift | Bump the version every time |

## 13. Changes

| Change | Breaking? |
| --- | --- |
| Add an optional field, endpoint or enum value | No |
| Add a required field to a write schema | **Yes** |
| Remove or rename a field, endpoint, enum value or `operationId` | **Yes** |
| Change a type or format | **Yes** |

Breaking changes are announced to the front-end team before release and called out in the changelog. The front end runs `ftg api diff` against the new spec and fails CI when a screen uses a field that no longer exists.

## 14. Linter (Spectral)

Run [Spectral](https://github.com/stoplightio/spectral) in backend CI on the generated spec:

```bash
npx @stoplight/spectral-cli lint openapi.json --ruleset .spectral.yaml --fail-severity=error
```

Starter `.spectral.yaml`, tested with Spectral CLI 6.11.1: the example in section 15 passes with zero errors, and a deliberately broken spec triggers every rule. Adjust the `422` rule if your API uses `400`:

```yaml
extends: ["spectral:oas"]

rules:
  # Built-in rules raised to errors
  operation-operationId: error
  operation-operationId-unique: error
  operation-tags: error
  operation-tag-defined: error
  oas3-schema: error
  array-items: error         # arrays must declare items
  oas3-api-servers: error
  operation-description: off # summary is enough
  info-contact: off

  ftg-operation-id-camel-case:
    description: operationId must be camelCase, e.g. createUser.
    severity: error
    given: "$.paths[*][get,post,put,patch,delete]"
    then:
      field: operationId
      function: casing
      functionOptions: { type: camel }

  ftg-single-tag:
    description: Each operation has exactly one tag (the resource).
    severity: error
    given: "$.paths[*][get,post,put,patch,delete]"
    then:
      field: tags
      function: schema
      functionOptions:
        schema: { type: array, minItems: 1, maxItems: 1 }

  ftg-named-request-body:
    description: Request bodies must reference a named schema.
    severity: error
    resolved: false
    given: "$.paths[*][post,put,patch].requestBody.content[*].schema"
    then:
      field: "$ref"
      function: truthy

  ftg-named-response-body:
    description: 2xx response bodies must reference a named schema.
    severity: error
    resolved: false
    given: "$.paths[*][*].responses[?(@property.match(/^2/))].content[*].schema"
    then:
      field: "$ref"
      function: truthy

  ftg-property-typed:
    description: Every schema property has a type or a $ref.
    severity: error
    resolved: false
    given: "$.components.schemas[*].properties[*]"
    then:
      function: schema
      functionOptions:
        schema:
          anyOf:
            - { required: [type] }
            - { required: ["$ref"] }
            - { required: [allOf] }

  ftg-at-suffix-is-datetime:
    description: Fields ending in "At" must be format date-time.
    severity: error
    resolved: false
    given: "$.components.schemas[*].properties[?(@property.match(/At$/))]"
    then:
      - field: format
        function: defined
      - field: format
        function: pattern
        functionOptions: { match: "^date-time$" }

  ftg-date-suffix-is-date:
    description: Fields ending in "Date" or "On" must be format date.
    severity: error
    resolved: false
    given: "$.components.schemas[*].properties[?(@property.match(/(Date|On)$/))]"
    then:
      - field: format
        function: defined
      - field: format
        function: pattern
        functionOptions: { match: "^date$" }

  ftg-write-schema-closed:
    description: Create/Update/Patch schemas set additionalProperties to false.
    severity: error
    resolved: false
    given: "$.components.schemas[?(@property.match(/(Create|Update|Patch)$/))]"
    then:
      - field: additionalProperties
        function: defined
      - field: additionalProperties
        function: enumeration
        functionOptions: { values: [false] }

  ftg-write-has-validation-error:
    description: POST/PUT/PATCH document a 422 validation error response.
    severity: error
    given: "$.paths[*][post,put,patch].responses"
    then:
      field: "422"
      function: truthy

  ftg-no-oneof-in-request:
    description: Avoid oneOf/anyOf in request bodies without a discriminator.
    severity: warn
    given: "$.paths[*][post,put,patch].requestBody.content[*].schema"
    then:
      function: schema
      functionOptions:
        schema:
          if: { anyOf: [{ required: [oneOf] }, { required: [anyOf] }] }
          then: { required: [discriminator] }
```

Rules the linter cannot check (reviewed by hand): accurate `required` lists, `<name>Id` ↔ `<name>` pairing, one pagination style, edit endpoints having a matching `GET /{id}`.

## 15. Example

A complete resource that follows every rule:

```yaml
openapi: 3.1.0
info:
  title: Core API
  version: 1.4.0
  description: Users, countries and related resources.
servers:
  - url: https://api.example.com
tags:
  - { name: User, description: Application users }
paths:
  /users:
    get:
      operationId: listUsers
      tags: [User]
      summary: List users
      parameters:
        - { name: page, in: query, schema: { type: integer, minimum: 0 } }
        - { name: size, in: query, schema: { type: integer, minimum: 1, maximum: 100 } }
        - name: sort
          in: query
          schema: { type: string, enum: [name, -name, createdAt, -createdAt] }
        - { name: status, in: query, schema: { $ref: '#/components/schemas/UserStatus' } }
      responses:
        "200":
          description: OK
          content: { application/json: { schema: { $ref: '#/components/schemas/UserPage' } } }
    post:
      operationId: createUser
      tags: [User]
      summary: Create a user
      requestBody:
        required: true
        content: { application/json: { schema: { $ref: '#/components/schemas/UserCreate' } } }
      responses:
        "201":
          description: Created
          content: { application/json: { schema: { $ref: '#/components/schemas/User' } } }
        "422":
          description: Validation failed
          content: { application/json: { schema: { $ref: '#/components/schemas/ValidationError' } } }
  /users/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: string, format: uuid } }
    get:
      operationId: getUser
      tags: [User]
      summary: Get a user
      responses:
        "200":
          description: OK
          content: { application/json: { schema: { $ref: '#/components/schemas/User' } } }
        "404": { description: Not found }
    put:
      operationId: updateUser
      tags: [User]
      summary: Update a user
      requestBody:
        required: true
        content: { application/json: { schema: { $ref: '#/components/schemas/UserUpdate' } } }
      responses:
        "200":
          description: OK
          content: { application/json: { schema: { $ref: '#/components/schemas/User' } } }
        "409": { description: Stale version }
        "422":
          description: Validation failed
          content: { application/json: { schema: { $ref: '#/components/schemas/ValidationError' } } }
    delete:
      operationId: deleteUser
      tags: [User]
      summary: Delete a user
      responses:
        "204": { description: Deleted }

components:
  schemas:
    UserStatus:
      type: string
      enum: [active, suspended, archived]
      x-enum-labels: { active: Active, suspended: Suspended, archived: Archived }

    CountryRef:
      type: object
      required: [id, name]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }

    User:
      type: object
      required: [id, firstName, lastName, email, status, country, createdAt, version]
      properties:
        id: { type: string, format: uuid, readOnly: true }
        firstName: { type: string, title: First name, example: Sara }
        lastName: { type: string, title: Last name, example: Ahmadi }
        email: { type: string, format: email, title: Email }
        phone: { type: [string, "null"], title: Phone }
        status: { $ref: '#/components/schemas/UserStatus' }
        birthDate: { type: [string, "null"], format: date, title: Birth date }
        country: { $ref: '#/components/schemas/CountryRef' }
        salary: { type: integer, format: int64, title: Salary, x-money: { unit: minor, currency: IRR } }
        createdAt: { type: string, format: date-time, readOnly: true }
        version: { type: integer, readOnly: true }

    UserCreate:
      type: object
      additionalProperties: false
      required: [firstName, lastName, email, status, countryId]
      properties:
        firstName: { type: string, title: First name, minLength: 1, maxLength: 100 }
        lastName: { type: string, title: Last name, minLength: 1, maxLength: 100 }
        email: { type: string, format: email, title: Email, maxLength: 254 }
        phone: { type: [string, "null"], title: Phone, pattern: "^\\+?[0-9]{7,15}$" }
        status: { $ref: '#/components/schemas/UserStatus' }
        birthDate: { type: [string, "null"], format: date, title: Birth date }
        countryId: { type: string, format: uuid, title: Country }
        salary: { type: integer, format: int64, minimum: 0, title: Salary, x-money: { unit: minor, currency: IRR } }

    UserUpdate:
      type: object
      additionalProperties: false
      required: [firstName, lastName, email, status, countryId, version]
      properties:
        firstName: { type: string, title: First name, minLength: 1, maxLength: 100 }
        lastName: { type: string, title: Last name, minLength: 1, maxLength: 100 }
        email: { type: string, format: email, title: Email, maxLength: 254 }
        phone: { type: [string, "null"], title: Phone, pattern: "^\\+?[0-9]{7,15}$" }
        status: { $ref: '#/components/schemas/UserStatus' }
        birthDate: { type: [string, "null"], format: date, title: Birth date }
        countryId: { type: string, format: uuid, title: Country }
        salary: { type: integer, format: int64, minimum: 0, title: Salary, x-money: { unit: minor, currency: IRR } }
        version: { type: integer }

    UserPage:
      type: object
      required: [items, total]
      properties:
        items: { type: array, items: { $ref: '#/components/schemas/User' } }
        total: { type: integer }

    ValidationError:
      type: object
      required: [message, errors]
      properties:
        message: { type: string }
        errors:
          type: array
          items:
            type: object
            required: [field, message]
            properties:
              field: { type: string }
              code: { type: string }
              message: { type: string }
```

`UserUpdate` repeats the fields of `UserCreate` on purpose: building it with `allOf` on a schema that has `additionalProperties: false` makes strict validators reject the extra `version` field.

## Checklist before publishing a spec

- [ ] Single bundled 3.1 (or 3.0.3) file, `info.version` bumped
- [ ] Spectral passes with zero errors
- [ ] Every operation: unique camelCase `operationId`, one tag, summary
- [ ] Every body: a named schema; read and write shapes separate
- [ ] `required` lists checked by hand
- [ ] Dates are `date`, instants are `date-time`, money is not a float
- [ ] Relations pair as `<name>Id` ↔ `<name>`
- [ ] Every edit endpoint has a matching `GET /{id}`
- [ ] `POST`/`PUT`/`PATCH` document the shared `ValidationError`
- [ ] Breaking changes announced
