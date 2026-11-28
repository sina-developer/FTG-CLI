import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { FormProvider, useForm, type FieldErrors as RhfErrors, type Resolver } from "react-hook-form";
import { fieldDecision, recordCapabilities, sectionAllowed, surfaceAllowed, type FieldDecision } from "../core/access";
import { initialValues } from "../core/form-values";
import type { FieldDef, FormDef, SectionView } from "../core/types";
import { SCHEMA_FORMAT } from "../core/version";
import { useFtg, type ApiResponse } from "./context";
import { FtgField, FtgRecordContext } from "./FtgField";
import { useGuard, useScope } from "./guard";
import { lineRules } from "./rules";
import { buildPath, buildPayload, defaultValidationErrors, FtgSubmitError, mapServerErrors, toFormData } from "./submit";

const columnsClass: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 md:grid-cols-2",
  3: "grid-cols-1 md:grid-cols-3",
  4: "grid-cols-1 md:grid-cols-4",
};

export type FtgFormProps = {
  form: FormDef;
  /** The record to edit, in the read shape. Left out, an edit form loads it through the API using `params`. */
  initial?: Record<string, unknown>;
  /** Path parameters of the operation, for example `{ id }`. */
  params?: Record<string, string | number>;
  /**
   * Replaces the built-in request. Receives the validated write payload. Throw `FtgSubmitError`
   * with the API response to have validation errors placed on the fields.
   */
  onSubmit?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
  onSuccess?: (result: unknown, payload: Record<string, unknown>) => void;
  onCancel?: () => void;
  /** Ask before the page is closed or reloaded while something typed was not saved. Default: off. */
  warnOnLeave?: boolean;
  /** Shown instead of the form when the user may not use it. Default: nothing. */
  deniedFallback?: ReactNode;
  className?: string;
};

type Values = Record<string, unknown>;

export function FtgForm({ form, initial, params, onSubmit, onSuccess, onCancel, warnOnLeave, deniedFallback, className }: FtgFormProps) {
  const { ui, t, apis, transforms, widgetMeta } = useFtg();
  const idPrefix = useId();
  // Who the permissions are for. What is loaded and typed belongs to that user.
  const scope = useScope();
  const operation = form.operation;
  if (!operation || typeof operation !== "object") {
    throw new Error(`ftg: form "${form.id}" has no operation. Pass the feature's api definition as \`operation\`.`);
  }
  if (form.format > SCHEMA_FORMAT) {
    console.error(`ftg: form "${form.id}" uses schema format ${form.format}; this ftg supports up to ${SCHEMA_FORMAT}. Upgrade ftg.`);
  }

  const api = apis[operation.api];
  const views = useMemo(() => form.sections.flatMap((section) => section.fields), [form.sections]);
  const fieldNames = useMemo(() => views.map((view) => view.name), [views]);
  // The form's own rules, and those the columns of its lists carry for each line.
  const rules = useMemo(() => [...(form.rules ?? []), ...lineRules(views)], [form.rules, views]);

  // Edit forms load their record through the paired GET when the caller did not pass one.
  const [loaded, setLoaded] = useState<Values | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const needsLoad = !initial && operation.kind !== "create" && Boolean(operation.readOperation && params && api);
  const readPath = needsLoad && operation.readOperation ? buildPath(operation.readOperation.path, params) : undefined;
  // Read through a ref: a provider that re-renders with a new `apis` object must not load the record again.
  const client = useRef(api);
  client.current = api;
  /** The request for the record that is on its way, so it is made once however often the effect runs. */
  const loading = useRef<{ path: string; response: Promise<ApiResponse> } | undefined>(undefined);
  useEffect(() => {
    const current = client.current;
    if (!readPath || !current) return;
    let cancelled = false;
    setLoadFailed(false);
    // React runs an effect twice in development: the second run joins the first one's request.
    let response = loading.current?.path === readPath ? loading.current.response : undefined;
    if (!response) {
      const started = current.request({ method: "GET", path: readPath });
      loading.current = { path: readPath, response: started };
      const done = () => {
        if (loading.current?.response === started) loading.current = undefined;
      };
      started.then(done, done);
      response = started;
    }
    response
      .then((response) => {
        if (cancelled) return;
        if (response.status >= 200 && response.status < 300) setLoaded(response.data as Values);
        else setLoadFailed(true);
      })
      .catch(() => !cancelled && setLoadFailed(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readPath, Boolean(api), scope]);

  const record = initial ?? loaded;
  const defaults = useMemo<Values>(() => {
    return initialValues(views, operation, record, transforms, widgetMeta);
  }, [record, operation, transforms, views, widgetMeta]);

  // Permissions: what the user may see and change on this entity. Decisions only narrow.
  const guard = useGuard(form.model.entity);
  const mode = operation.kind === "create" ? "create" : "edit";
  // The record itself can refuse to be changed (an approved invoice, say).
  const recordLocked = mode === "edit" && recordCapabilities(guard.access, record)?.update === false;
  // A section this user may not see is not drawn, and its fields count as hidden: neither checked nor sent.
  const shownSections = useMemo(() => form.sections.filter((section) => sectionAllowed(guard.access, operation.id, section.id, guard.can)), [form.sections, guard.access, guard.can, operation.id]);
  const decisions = useMemo<Record<string, FieldDecision>>(() => {
    const shown = new Set(shownSections.flatMap((section) => section.fields.map((view) => view.name)));
    return Object.fromEntries(views.map((view) => [view.name, shown.has(view.name) ? fieldDecision(guard.access, view.name, mode, guard.can, record) : "hidden"]));
  }, [views, shownSections, guard.access, guard.can, mode, record]);
  // A field the user may not see or change is neither validated nor sent.
  const excluded = useRef<ReadonlySet<string>>(new Set());
  excluded.current = new Set(views.filter((view) => recordLocked || decisions[view.name] !== "enabled").map((view) => view.name));

  // What the record looked like when the form was filled: a form of a `partial` operation sends only what differs from it.
  const baseline = useRef<Values>(defaults);
  const nothingChanged = useRef(false);
  const [info, setInfo] = useState<string>();

  const resolver = useCallback<Resolver<Values>>(
    async (values) => {
      const { payload, errors, nested, inside, unchanged } = buildPayload(operation, rules, values, transforms, excluded.current, baseline.current);
      nothingChanged.current = unchanged;
      const merged: Record<string, unknown> = { ...errors };
      // An object drawn field by field: an entry per field of it, and `root` for the object itself.
      for (const [name, fields] of Object.entries(inside)) merged[name] = { ...fields, ...(errors[name] ? { root: errors[name] } : {}) };
      for (const [name, lines] of Object.entries(nested)) {
        // The shape react-hook-form uses for lists: an entry per line, and `root` for the list itself.
        merged[name] = Object.assign([...lines], errors[name] ? { root: errors[name] } : {});
      }
      return Object.keys(merged).length > 0
        ? { values: {}, errors: merged as unknown as RhfErrors<Values> }
        : { values: payload, errors: {} };
    },
    [operation, rules, transforms],
  );

  const methods = useForm<Values>({ defaultValues: defaults, resolver, mode: "onTouched" });
  // Refill the form only when the record itself changes (it loaded, or another one was passed).
  // A parent re-rendering with new prop objects must never wipe what the user typed.
  const recordKey = useMemo(() => JSON.stringify(record ?? null), [record]);
  const filledFor = useRef(recordKey);
  useEffect(() => {
    if (filledFor.current === recordKey) return;
    filledFor.current = recordKey;
    baseline.current = defaults;
    methods.reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordKey]);

  // Another user, or the same one in another company: nothing loaded or typed for the previous one stays.
  const scoped = useRef(scope);
  useEffect(() => {
    if (scoped.current === scope) return;
    scoped.current = scope;
    loading.current = undefined;
    setLoaded(undefined);
    setFormErrors([]);
    setInfo(undefined);
    const fresh = initialValues(views, operation, initial, transforms, widgetMeta);
    baseline.current = fresh;
    methods.reset(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const unsaved = warnOnLeave === true && methods.formState.isDirty && !methods.formState.isSubmitSuccessful;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const sections = shownSections;
  const paged = form.layout.type !== "grid" && sections.length > 1;

  const focusFirstError = (names: string[]) => {
    const first = views.find((view) => names.includes(view.name));
    if (!first) return;
    if (paged) {
      const index = sections.findIndex((section) => section.fields.some((view) => view.name === first.name));
      if (index >= 0) setActive(index);
    }
    // After the tab or step with the field has rendered.
    setTimeout(() => document.getElementById(`${idPrefix}-${first.name}`)?.focus(), 0);
  };

  const handleFailure = (status: number, data: unknown) => {
    const convention = api?.conventions?.validationErrors ?? defaultValidationErrors;
    const statuses = operation.validationErrorStatus ?? convention.status;
    if (statuses.includes(status) || convention.status.includes(status)) {
      const mapped = mapServerErrors(data, convention, fieldNames, views.filter((view) => isObjectList(operation.write.fields[view.name])).map((view) => view.name), views.filter((view) => isGroup(operation.write.fields[view.name])).map((view) => view.name));
      for (const [name, message] of Object.entries(mapped.fields)) {
        methods.setError(name, { type: "server", message });
      }
      setFormErrors(mapped.form.length > 0 || Object.keys(mapped.fields).length > 0 ? mapped.form : [t("ftg.form.submitFailed")]);
      focusFirstError(Object.keys(mapped.fields).map((name) => name.split(".")[0] as string));
      return;
    }
    setFormErrors([t(status === 409 || status === 412 ? "ftg.form.conflict" : "ftg.form.submitFailed")]);
  };

  const submit = methods.handleSubmit(
    async (payload) => {
      setFormErrors([]);
      setInfo(undefined);
      if (nothingChanged.current) {
        // Nothing differs from the record: there is nothing to ask the API for.
        setInfo(t("ftg.form.unchanged"));
        return;
      }
      try {
        let result: unknown;
        if (onSubmit) {
          result = await onSubmit(payload);
        } else {
          if (!api) {
            throw new Error(
              `ftg: no API client named "${operation.api}". Pass <FtgProvider apis={{ ${operation.api}: { request } }}> or an onSubmit prop.`,
            );
          }
          const response = await api.request({
            method: operation.method,
            path: buildPath(operation.path, params),
            // An endpoint that takes files gets form data; the API client must pass it on as it is.
            body: operation.encoding === "multipart" ? toFormData(payload) : payload,
          });
          if (response.status < 200 || response.status >= 300) {
            handleFailure(response.status, response.data);
            return;
          }
          result = response.data;
        }
        // What was just saved is the record now: the next save sends only what changes from here.
        if (operation.partial) baseline.current = { ...methods.getValues() };
        onSuccess?.(result, payload);
      } catch (error) {
        if (error instanceof FtgSubmitError) handleFailure(error.status, error.data);
        else {
          console.error(error);
          setFormErrors([t("ftg.form.submitFailed")]);
        }
      }
    },
    (errors) => focusFirstError(Object.keys(errors)),
  );

  if (guard.access && guard.status === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("ftg.form.loading")}
      </p>
    );
  }
  // Not known, not configured or not allowed: all three are "no".
  if (guard.access && (guard.status !== "ready" || !surfaceAllowed(guard.access, operation.id, guard.can))) return <>{deniedFallback ?? null}</>;

  if (needsLoad && !record) {
    return (
      <p role={loadFailed ? "alert" : "status"} className="text-sm text-muted-foreground">
        {t(loadFailed ? "ftg.form.loadFailed" : "ftg.form.loading")}
      </p>
    );
  }

  const grid = (section: SectionView) => (
    <div className={`grid gap-4 ${columnsClass[form.layout.columns] ?? columnsClass[1]}`}>
      {section.fields.map((view) => {
        const field = operation.write.fields[view.name];
        // A view for a field the API no longer has is skipped; `ftg validate` reports it.
        if (!field) return null;
        const decision = decisions[view.name] ?? "enabled";
        if (decision === "hidden") return null;
        return <FtgField key={view.name} view={view} field={field} rules={form.rules} idPrefix={idPrefix} locked={recordLocked || decision === "disabled"} />;
      })}
    </div>
  );

  const heading = (section: SectionView) =>
    section.title || section.description ? (
      <div className="flex flex-col gap-1">
        {section.title ? <h3 className="text-base font-medium">{t(section.title)}</h3> : null}
        {section.description ? <p className="text-sm text-muted-foreground">{t(section.description)}</p> : null}
      </div>
    ) : null;

  const sectionTitle = (section: SectionView, index: number) => (section.title ? t(section.title) : String(index + 1));
  const submitting = methods.formState.isSubmitting;
  const isWizard = form.layout.type === "wizard" && paged;
  const lastStep = active === sections.length - 1;

  let body: ReactNode;
  if (isWizard) {
    const section = sections[active] ?? sections[0];
    body = section ? (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t("ftg.form.step", { current: active + 1, total: sections.length })}
          {section.title ? ` · ${t(section.title)}` : ""}
        </p>
        {section.description ? <p className="text-sm text-muted-foreground">{t(section.description)}</p> : null}
        {grid(section)}
      </div>
    ) : null;
  } else if (form.layout.type === "tabs" && paged) {
    body = (
      <ui.Tabs
        value={sections[active]?.id}
        onValueChange={(value) => setActive(Math.max(0, sections.findIndex((section) => section.id === value)))}
        className="flex flex-col gap-4"
      >
        <ui.TabsList>
          {sections.map((section, index) => (
            <ui.TabsTrigger key={section.id} value={section.id}>
              {sectionTitle(section, index)}
            </ui.TabsTrigger>
          ))}
        </ui.TabsList>
        {sections.map((section) => (
          <ui.TabsContent key={section.id} value={section.id} className="flex flex-col gap-4">
            {section.description ? <p className="text-sm text-muted-foreground">{t(section.description)}</p> : null}
            {grid(section)}
          </ui.TabsContent>
        ))}
      </ui.Tabs>
    );
  } else {
    body = sections.map((section) => (
      <section key={section.id} className="flex flex-col gap-4">
        {heading(section)}
        {grid(section)}
      </section>
    ));
  }

  const next = async () => {
    const names = (sections[active]?.fields ?? []).map((view) => view.name);
    // Per-step validation: only this step's fields must be valid to move on.
    const valid = await methods.trigger(names);
    if (valid) setActive((index) => Math.min(index + 1, sections.length - 1));
    else focusFirstError(names.filter((name) => methods.getFieldState(name).invalid));
  };

  return (
    <FormProvider {...methods}>
     <FtgRecordContext.Provider value={record}>
      <form
        noValidate
        onSubmit={(event) => {
          if (isWizard && !lastStep) {
            // Enter on an earlier step moves forward instead of submitting.
            event.preventDefault();
            void next();
            return;
          }
          void submit(event);
        }}
        className={`flex flex-col gap-6 ${className ?? ""}`}
        data-ftg-form={form.id}
      >
        {body}
        {info ? (
          <p role="status" className="text-sm text-muted-foreground" data-ftg-form-info>
            {info}
          </p>
        ) : null}
        {formErrors.length > 0 ? (
          <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
            {formErrors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          {onCancel ? (
            <ui.Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
              {t("ftg.form.cancel")}
            </ui.Button>
          ) : null}
          {isWizard && active > 0 ? (
            <ui.Button type="button" variant="outline" onClick={() => setActive((index) => index - 1)} disabled={submitting}>
              {t("ftg.form.back")}
            </ui.Button>
          ) : null}
          {isWizard && !lastStep ? (
            <ui.Button type="button" onClick={() => void next()}>
              {t("ftg.form.next")}
            </ui.Button>
          ) : recordLocked ? null : (
            <ui.Button type="submit" disabled={submitting}>
              {submitting ? t("ftg.form.submitting") : t(form.submit.label)}
            </ui.Button>
          )}
        </div>
      </form>
     </FtgRecordContext.Provider>
    </FormProvider>
  );
}

/** An object with fields of its own, drawn field by field: an error can belong to one of them. */
function isGroup(field: FieldDef | undefined): boolean {
  return field?.type === "object" && Object.keys(field.fields ?? {}).length > 0;
}

/** A list whose items are objects (lines, cards): an error can belong to one field of one item. */
function isObjectList(field: FieldDef | undefined): boolean {
  return field?.type === "array" && field.items?.type === "object";
}
