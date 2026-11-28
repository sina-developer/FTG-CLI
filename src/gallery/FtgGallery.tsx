import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { FormProvider, useForm, useFormContext, useWatch, type FieldErrors as RhfErrors, type Resolver } from "react-hook-form";
import { initialValues } from "../core/form-values";
import type { FieldView, OperationDef } from "../core/types";
import { decodeMessage } from "../core/zod";
import { FtgDataSources, useFtg } from "../form/context";
import { FtgField } from "../form/FtgField";
import { buildPayload } from "../form/submit";
import { builtinWidgets } from "../widgets/components";
import { buildStory, printCode, storyView } from "./build";
import { galleryGroups, galleryStories, galleryWidgets, type GalleryField, type GalleryStory } from "./stories";

export type FtgGalleryProps = {
  /**
   * Examples of your own: for the project's widgets (registered on the provider), or more
   * examples of a built-in one. A project widget without an example is shown on a text field.
   */
  stories?: GalleryStory[];
  className?: string;
};

type Values = Record<string, unknown>;
type Card = { widget: string; group: string; since?: string; description: string; picked?: string; stories: GalleryStory[] };

const PROJECT = "project";
const SAMPLE_ERROR = "Sample error: this is how a message looks under the input.";
const anchor = (widget: string) => `ftg-input-${widget}`;
const pre = "overflow-x-auto rounded-md bg-muted p-3 text-left font-mono text-xs leading-relaxed";

/** Text with `code` in it, the way the widget descriptions are written. */
function Rich({ text }: { text: string }) {
  const parts = text.split("`");
  // An odd number of marks is not a pair of them: shown as it is.
  // The page's own texts are English: <bdi> keeps their punctuation in place on a right-to-left page.
  if (parts.length % 2 === 0) return <bdi>{text}</bdi>;
  return (
    <bdi>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <code key={index} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.9em]">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </bdi>
  );
}

/** The name a data source would have in a project, in place of the example's private one. */
function shownView(story: GalleryStory, entry: GalleryField): FieldView {
  const view = storyView(story, entry);
  if (!view.dataSource) return view;
  const base = entry.field.relation?.readField ?? entry.name.replace(/Ids?$/, "");
  return { ...view, dataSource: `${base}.options` };
}

function codeOf(story: GalleryStory): { form: string; model: string } {
  return {
    form: story.fields.map((entry) => `${printCode(shownView(story, entry))},`).join("\n"),
    model: story.fields.map((entry) => `${entry.name}: ${printCode(entry.field)},`).join("\n"),
  };
}

/** A file cannot be printed: its name and size stand for it. */
const fileAsText = (_key: string, value: unknown) => (typeof File !== "undefined" && value instanceof File ? `(file) ${value.name}, ${value.size} bytes` : value);

/** The examples' stand-in for a project's uploader: nothing is sent anywhere, and the address is made up. */
const galleryUploaders = { files: async (file: File) => ({ value: `https://files.example.com/${encodeURIComponent(file.name)}`, name: file.name }) };

/** What the example would send right now, worked out the way a form does on submit. */
function Sends({ operation }: { operation: OperationDef }) {
  const { transforms, t } = useFtg();
  const { control } = useFormContext<Values>();
  const values = useWatch({ control }) as Values;
  const { payload, errors, nested } = useMemo(() => buildPayload(operation, undefined, values, transforms), [operation, values, transforms]);
  const problems = [
    ...Object.entries(errors).map(([name, error]) => {
      const decoded = decodeMessage(error.message);
      return `${name}: ${t(decoded.key, decoded.params)}`;
    }),
    ...Object.keys(nested)
      .filter((name) => !(name in errors))
      .map((name) => `${name}: an item is not complete`),
  ];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium text-muted-foreground">Sends</p>
      <pre dir="ltr" className={pre} data-ftg-story-sends>
        {JSON.stringify(payload, fileAsText, 2)}
      </pre>
      {problems.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground" data-ftg-story-problems>
          <li>Not valid yet, so a form would not send it:</li>
          {problems.map((problem) => (
            <li key={problem} dir="ltr" className="font-mono">
              {problem}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Code({ story, open }: { story: GalleryStory; open: boolean }) {
  const { ui } = useFtg();
  const code = useMemo(() => codeOf(story), [story]);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(code.form).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <details open={open} className="flex flex-col gap-2 text-xs" data-ftg-story-code>
      <summary className="cursor-pointer select-none font-medium text-muted-foreground">Code</summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">In the form file</span>
          <ui.Button type="button" variant="ghost" size="sm" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </ui.Button>
        </div>
        <pre dir="ltr" className={pre}>
          {code.form}
        </pre>
        <span className="text-muted-foreground">The field in the model (generated from the spec)</span>
        <pre dir="ltr" className={pre}>
          {code.model}
        </pre>
      </div>
    </details>
  );
}

function StoryView({ story, sample, disabled, errors, code, wide }: { story: GalleryStory; sample: boolean; disabled: boolean; errors: boolean; code: boolean; wide: boolean }) {
  const { widgetMeta, transforms } = useFtg();
  const idPrefix = useId();
  const built = useMemo(() => buildStory(story, widgetMeta), [story, widgetMeta]);
  const defaults = useMemo(
    () => initialValues(built.views, built.operation, sample ? built.record : undefined, transforms, widgetMeta),
    [built, sample, transforms, widgetMeta],
  );

  // Validation is the form engine's: the model's limits, through the operation's transforms.
  const resolver = useCallback<Resolver<Values>>(
    async (values) => {
      const { payload, errors: found, nested, inside } = buildPayload(built.operation, undefined, values, transforms);
      const merged: Record<string, unknown> = { ...found };
      for (const [name, fields] of Object.entries(inside)) merged[name] = { ...fields, ...(found[name] ? { root: found[name] } : {}) };
      for (const [name, lines] of Object.entries(nested)) merged[name] = Object.assign([...lines], found[name] ? { root: found[name] } : {});
      return Object.keys(merged).length > 0 ? { values: {}, errors: merged as unknown as RhfErrors<Values> } : { values: payload, errors: {} };
    },
    [built.operation, transforms],
  );
  const methods = useForm<Values>({ defaultValues: defaults, resolver, mode: "onTouched" });

  const drawn = built.views.filter((view) => !widgetMeta[view.widget]?.hidden);
  useEffect(() => {
    if (errors) for (const view of drawn) methods.setError(view.name, { type: "example", message: SAMPLE_ERROR });
    else methods.clearErrors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors]);

  return (
    <FtgDataSources dataSources={built.dataSources} uploaders={galleryUploaders}>
      <FormProvider {...methods}>
        <div className={`grid gap-4 px-4 py-4 ${wide ? "" : "lg:grid-cols-2"}`} data-ftg-story={story.id}>
          <div className="flex min-w-0 flex-col gap-3">
            {story.title ? (
              <p className="text-sm font-medium">
                <bdi>{story.title}</bdi>
              </p>
            ) : null}
            <div className="flex flex-col gap-4">
              {built.views.map((view) => {
                const field = built.operation.write.fields[view.name];
                return field ? <FtgField key={view.name} view={view} field={field} idPrefix={idPrefix} locked={disabled} /> : null;
              })}
              {drawn.length === 0 ? <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">Nothing is drawn for this input.</p> : null}
            </div>
            {story.note ? (
              <p className="text-xs text-muted-foreground">
                <Rich text={story.note} />
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <Sends operation={built.operation} />
            <Code story={story} open={code} />
          </div>
        </div>
      </FormProvider>
    </FtgDataSources>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const { ui } = useFtg();
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <ui.Switch id={id} checked={checked} onCheckedChange={onChange} />
      <ui.Label htmlFor={id} className="text-sm font-normal">
        {label}
      </ui.Label>
    </div>
  );
}

/**
 * Every input type on one page, live: drawn with the UI kit of the provider it sits in, each
 * with examples, the request body it would send right now, and the lines to write in a form file.
 * Render it inside `<FtgProvider>`; widgets the project registered there are shown first.
 */
export function FtgGallery({ stories: own, className }: FtgGalleryProps) {
  const { ui, widgets, widgetMeta } = useFtg();
  const [query, setQuery] = useState("");
  const [sample, setSample] = useState(true);
  const [disabled, setDisabled] = useState(false);
  const [errors, setErrors] = useState(false);
  const [code, setCode] = useState(false);

  const cards = useMemo<Card[]>(() => {
    const extra = own ?? [];
    const projectNames = Object.keys(widgets).filter((name) => widgets[name] !== builtinWidgets[name]).sort();
    const project: Card[] = projectNames.map((name) => {
      const given = extra.filter((story) => story.widget === name);
      return {
        widget: name,
        group: PROJECT,
        description: "A widget this project registered on the provider.",
        stories:
          given.length > 0
            ? given
            : [{ id: name, widget: name, note: "No example was given for this widget, so it is shown on a text field. Pass one in the `stories` prop.", fields: [{ name: "value", label: name, field: { type: "string", required: false } }] }],
      };
    });
    const builtin: Card[] = [];
    for (const [name, placed] of Object.entries(galleryWidgets)) {
      const meta = widgetMeta[name];
      // A built-in whose name the project draws itself is shown above, as the project's.
      if (!meta || projectNames.includes(name)) continue;
      builtin.push({
        widget: name,
        group: placed.group,
        since: meta.since,
        description: meta.description,
        picked: placed.picked,
        stories: [...galleryStories, ...extra].filter((story) => story.widget === name),
      });
    }
    return [...project, ...builtin];
  }, [own, widgets, widgetMeta]);

  const groups = useMemo(() => [{ id: PROJECT, title: "This project" }, ...galleryGroups], []);
  const wanted = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!wanted) return cards;
    return cards.filter((card) => {
      const group = groups.find((entry) => entry.id === card.group)?.title ?? "";
      const haystack = [card.widget, card.description, card.picked ?? "", group, ...card.stories.flatMap((story) => [story.title ?? "", ...story.fields.map((entry) => entry.label)])].join(" ").toLowerCase();
      return wanted.split(/\s+/).every((word) => haystack.includes(word));
    });
  }, [cards, groups, wanted]);

  const go = (widget: string) => document.getElementById(anchor(widget))?.scrollIntoView?.({ behavior: "smooth", block: "start" });

  return (
    <div className={`flex flex-col gap-6 md:flex-row md:items-start ${className ?? ""}`} data-ftg-gallery={shown.length}>
      <aside className="flex shrink-0 flex-col gap-4 md:sticky md:top-4 md:max-h-[calc(100vh-2rem)] md:w-56 md:overflow-y-auto md:pe-2">
        <ui.Input type="search" value={query} placeholder="Search input types" aria-label="Search input types" onChange={(event) => setQuery(event.target.value)} />
        <div className="flex flex-row flex-wrap gap-x-5 gap-y-2 md:flex-col">
          <Toggle label="Sample values" checked={sample} onChange={setSample} />
          <Toggle label="Disabled" checked={disabled} onChange={setDisabled} />
          <Toggle label="With an error" checked={errors} onChange={setErrors} />
          <Toggle label="Show code" checked={code} onChange={setCode} />
        </div>
        <nav className="hidden flex-col gap-3 text-sm md:flex" aria-label="Input types">
          {groups.map((group) => {
            const inGroup = shown.filter((card) => card.group === group.id);
            if (inGroup.length === 0) return null;
            return (
              <div key={group.id} className="flex flex-col gap-1">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{group.title}</p>
                {inGroup.map((card) => (
                  <button key={card.widget} type="button" onClick={() => go(card.widget)} className="rounded-sm px-1 py-0.5 text-start font-mono text-xs hover:bg-muted">
                    {card.widget}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Input types</h1>
          <p className="text-sm text-muted-foreground" data-ftg-gallery-count>
            <bdi>
              {shown.length === cards.length ? `${cards.length} input types.` : `${shown.length} of ${cards.length} input types.`} Each one is live: type into it and watch what it would send.
            </bdi>
          </p>
        </header>
        {shown.length === 0 ? <p className="text-sm text-muted-foreground">No input type matches "{query}".</p> : null}
        {groups.map((group) => {
          const inGroup = shown.filter((card) => card.group === group.id);
          if (inGroup.length === 0) return null;
          return (
            <section key={group.id} className="flex flex-col gap-4" data-ftg-gallery-group={group.id}>
              <h2 className="text-base font-semibold">{group.title}</h2>
              {inGroup.map((card) => (
                <article key={card.widget} id={anchor(card.widget)} className="scroll-mt-4 rounded-lg border bg-card text-card-foreground" data-ftg-gallery-card={card.widget}>
                  <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-4 py-3">
                    <h3 className="font-mono text-sm font-semibold">{card.widget}</h3>
                    {card.since ? <span className="text-xs text-muted-foreground">since {card.since}</span> : null}
                    <p className="basis-full text-sm text-muted-foreground">
                      <Rich text={card.description} />
                    </p>
                    {card.picked ? (
                      <p className="basis-full text-xs text-muted-foreground">
                        <Rich text={card.picked} />
                      </p>
                    ) : null}
                  </header>
                  <div className="divide-y">
                    {card.stories.map((story) => (
                      // A new start when the values it begins with change.
                      <StoryView key={`${story.id}:${sample}`} story={story} sample={sample} disabled={disabled} errors={errors} code={code} wide={Boolean(widgetMeta[card.widget]?.wide)} />
                    ))}
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
