# Adding an input type (widget)

A widget is one input type: `email`, `money`, `radio`. The package starts with a small set on purpose. New ones are added one at a time, each in a minor release, and projects that upgrade keep working without changes.

## How a widget is built

Each widget is a folder with two files:

```
src/widgets/national-id/
  meta.ts       # data only: name, when the generator picks it, transforms, terminal sketch
  widget.tsx    # the React component
```

They are separate because the CLI reads `meta.ts` and must not load React.

| `meta.ts` field | Meaning |
| --- | --- |
| `name` | What forms write in `widget: "…"`. Permanent once released |
| `since` | The version that introduced it |
| `ui` | UI contract primitives it draws with. `ftg init` installs the matching shadcn components |
| `match(field, name)` | How well it fits a Model field. `0` = never picked automatically. Highest score wins |
| `empty` | The value of an untouched field (`""`, `null`, `false`) |
| `sketch` | One line, at most 24 characters, for the terminal layout preview |
| `transforms(name, field)` | Optional extra `toForm` / `toWrite` steps, by transform name |
| `hidden` | Kept in form state, never drawn |
| `wide` | Takes the full row in a layout with more than one column (a grid of lines, a list of cards) |
| `types` | The kinds of field it can hold (`["array"]`). `ftg validate` reports it on any other kind. Leave out for a widget that takes anything |
| `requires` | Keys of the view's `options` it cannot work without (`["mask"]`) |
| `options(name, field)` | The `options` a newly generated view starts with, worked out from the field (the unit of a duration) |

Built-in `match` scores, so you can place a new widget among them: `1` fallback (text), `10` by type, `20` to `50` by format or hint, `100` forced (hidden).

The component receives `WidgetProps`: `value`, `onChange`, `onBlur`, `id`, `disabled`, `invalid`, `describedBy`, `options`, the field definition, the view, `ui` (the injected kit), `t` and `locale`.

## Steps

```bash
npm run widget:new -- national-id
```

This creates the folder, adds the two imports (`src/widgets/metas.ts`, `src/widgets/components.ts`) and adds the name to `src/widgets/manifest.json`. Then:

1. Fill in `meta.ts`. Leave `match: () => 0` if forms should opt in by name; return a score to make the generator choose it.
2. Write `widget.tsx`.
3. If it needs a UI primitive the contract does not have, add it to `src/core/ui-contract.ts` as **optional** (`Calendar?: …`) and map it in `shadcnComponentFor`. The widget must handle the primitive being absent.
4. Add a test in `tests/form.test.tsx` if it has behavior of its own.
5. Put it on the gallery page: in `src/gallery/stories.ts`, add it to `galleryWidgets` (its group, and one line on when the generator picks it) and give it at least one example in `galleryStories`. One more example per option worth showing. `tests/gallery.test.tsx` fails until this is done.
6. Name it in `skill/reference/forms.md` and the README table (`tests/skill.test.ts` checks the first).
7. `npm test`. Bump the minor version in `package.json` and `src/core/version.ts`, and add a `CHANGELOG.md` entry.

A widget that deals with more than its own field says so in its meta with `fields: (view) => [...]` (the last day of a `date-range`). It then gets `props.form` (`values()`, `set(name, value)`, `error(name)`, `record`) and is drawn again when one of those fields changes. A widget that searches reads its data source from `props.registry.dataSources` and passes `search`; one that sends files reads `props.registry.uploaders`.

## Rules for the component

- Draw only with `props.ui` and Tailwind token utilities (`gap-2`, `text-muted-foreground`). No imports from a UI kit, no arbitrary values.
- Put `props.id` on the focusable element, and pass `aria-invalid` and `aria-describedby` through. The label, error text and focus-on-error depend on them.
- Do not validate. Validation comes from the Model. Report what the user entered; report unparseable input in a way validation will catch (the number widget reports `NaN`).
- Do not fetch. Choices arrive in `props.options` from the field's data source.
- The wire format is not the widget's concern. `jalali-date` shows Persian dates and still reports `YYYY-MM-DD`.
- A widget made of several parts puts `data-ftg-widget="<name>"` on its outer element, and `fillForm` in `ftg/testing` learns to fill it (`src/testing/index.ts`), so generated tests can use it.
- Prefer what the UI contract already has. The widgets of 0.9.0 (calendar, slider, chips) were built without a new primitive: they use the kit's `Checkbox` and `Badge` when the project has them and native elements when it does not.

## Backward compatibility

Projects store widget names in their form files, so these hold for every release:

| Change | Allowed? | Release |
| --- | --- | --- |
| Add a widget | Yes | Minor. A project that already registered a widget of that name keeps its own (see below) |
| Add an optional key to `WidgetMeta`, `WidgetProps`, `FieldDef`, `FieldView` | Yes | Minor |
| Add an optional UI contract primitive | Yes | Minor |
| Add a built-in transform | Yes | Minor |
| Raise a widget's `match` score so the generator picks it for more fields | Yes, noted in the changelog. Existing form files are not touched; only new generations differ | Minor |
| Remove or rename a widget or a transform | No. Keep the old name working and add a new one | n/a |
| Change the type of value a widget reports | No. Add a new widget | n/a |
| Add a required UI contract primitive | Only in a major | Major |
| Change the schema format (`SCHEMA_FORMAT`) | Only in a major, with a migration | Major |

What enforces it:

- `src/widgets/manifest.json` lists every released widget with its version. `tests/widgets.test.ts` fails if a listed name is missing or its `since` changed.
- The same test file pins the list of built-in transforms.
- `format: 1` is written into every generated schema. The engine and `ftg validate` report a schema newer than they understand instead of misreading it.
- A built-in added after the first fourteen never takes over a name a project already uses. The provider draws the project's widget, and `metasFor` (`src/widgets/metas.ts`) hides the built-in's metadata for that name everywhere: empty value, transforms, checks. `ftg validate` warns with `WIDGET_SHADOWS_BUILTIN`. Tests: `tests/widgets-more.test.tsx` and `tests/widgets-more-cli.test.ts`.
- At runtime, a form that names a widget the installed package does not have (a schema written for a newer version) logs an error and falls back to `text`, so the screen still works.

## A project-only widget

When a widget is specific to one project, it does not need a release:

```tsx
// src/ftg/registry/index.ts
import type { WidgetComponent, WidgetProps } from "ftg/form";

function ColorPicker(props: WidgetProps) { /* … */ }

export const widgets: Record<string, WidgetComponent> = { "color-picker": ColorPicker };
```

```ts
// ftg.config.ts
registry: { widgets: ["color-picker"], dataSources: [], transforms: [] },
```

Pass `widgets` to `<FtgProvider>` and use `widget: "color-picker"` in a form. To see it beside the built-ins, render `<FtgGallery stories={[…]} />` from `ftg/gallery` inside that provider with an example for it. A project name cannot replace one of the fourteen original built-ins (`text`, `email`, `password`, `phone`, `textarea`, `number`, `money`, `select`, `radio`, `switch`, `date`, `datetime`, `hidden`, `line-items`). If ftg later adds a built-in with the name of your widget, yours keeps working and ftg's is not used in your project until you remove yours. If several projects end up registering the same widget, move it into this package.
