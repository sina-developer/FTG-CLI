import { useEffect, useMemo, useRef, useState } from "react";
import { asList, partButton } from "../shared";
import type { WidgetProps } from "../types";

const isFile = (value: unknown): value is File => typeof File !== "undefined" && value instanceof File;

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Whether a stored value can be shown as a picture: an address a browser can load. */
const showable = (value: string) => /^(https?:|blob:|data:image\/|\/)/.test(value);

/** A picture of a chosen file. The address made for a file is given back when it is no longer shown. */
function Thumb({ value }: { value: unknown }) {
  const made = useMemo(() => (isFile(value) && typeof URL.createObjectURL === "function" ? URL.createObjectURL(value) : undefined), [value]);
  useEffect(() => () => (made ? URL.revokeObjectURL(made) : undefined), [made]);
  const src = made ?? (typeof value === "string" && showable(value) ? value : undefined);
  if (!src) return <span className="flex size-12 shrink-0 items-center justify-center rounded-md border bg-muted text-xs text-muted-foreground">?</span>;
  return <img src={src} alt="" className="size-12 shrink-0 rounded-md border object-cover" />;
}

/**
 * The body of the `file` and `image` widgets. Two ways to hold a file, decided by the field:
 * - a `binary` field (an endpoint that takes form data) keeps the file itself, sent with the form;
 * - any other field keeps what an uploader gave back for it (a URL, an ID): the file is sent
 *   at once through the uploader named in `options.upload`.
 */
export function Upload({ props, image }: { props: WidgetProps; image?: boolean }) {
  const { ui, t, view, field } = props;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** File names of what was uploaded, by the value stored for it. */
  const [names, setNames] = useState<Record<string, string>>({});
  const [over, setOver] = useState(false);

  const many = field.type === "array";
  const binary = (many ? field.items?.format : field.format) === "binary";
  const uploadName = typeof view.options?.upload === "string" ? view.options.upload : undefined;
  const accept = typeof view.options?.accept === "string" ? view.options.accept : image ? "image/*" : undefined;
  const maxSize = typeof view.options?.maxSize === "number" ? view.options.maxSize : undefined;
  const values = many ? asList(props.value) : props.value === null || props.value === undefined || props.value === "" ? [] : [props.value];
  const full = many && field.maxItems !== undefined && values.length >= field.maxItems;

  const take = async (picked: File[]) => {
    setProblem(undefined);
    const fits = picked.filter((file) => maxSize === undefined || file.size <= maxSize);
    if (fits.length < picked.length && maxSize !== undefined) setProblem(t("ftg.file.tooLarge", { max: formatSize(maxSize) }));
    const files = many ? fits : fits.slice(0, 1);
    if (files.length === 0) return;
    let next: unknown[] = files;
    if (!binary) {
      const uploader = uploadName ? props.registry?.uploaders?.[uploadName] : undefined;
      if (!uploader) {
        console.error(
          uploadName
            ? `ftg: uploader "${uploadName}" (field "${props.name}") is not registered. Pass it to <FtgProvider uploaders={{ "${uploadName}": upload }}>.`
            : `ftg: field "${props.name}" is not a file in the API (format: binary), so its file must be sent first: name an uploader in options.upload.`,
        );
        setProblem(t("ftg.file.failed"));
        return;
      }
      setBusy(true);
      try {
        next = [];
        const added: Record<string, string> = {};
        for (const file of files) {
          const result = await uploader(file, { field: props.name });
          const value = typeof result === "string" ? result : result.value;
          added[value] = typeof result === "string" ? file.name : (result.name ?? file.name);
          next.push(value);
        }
        setNames((current) => ({ ...current, ...added }));
      } catch {
        setProblem(t("ftg.file.failed"));
        return;
      } finally {
        setBusy(false);
      }
    }
    props.onChange(many ? [...values, ...next] : next[0]);
    props.onBlur();
  };

  const remove = (index: number) => {
    setProblem(undefined);
    props.onChange(many ? values.filter((_value, position) => position !== index) : binary ? null : "");
    props.onBlur();
  };
  const nameOf = (value: unknown) => (isFile(value) ? value.name : typeof value === "string" ? (names[value] ?? decodeURIComponent(value.split(/[?#]/)[0]?.split("/").pop() || value)) : String(value));

  return (
    <div className="flex flex-col gap-2" data-ftg-widget={image ? "image" : "file"}>
      <div
        className={`flex flex-wrap items-center gap-3 rounded-md border border-dashed px-3 py-3 text-sm ${over ? "border-primary bg-accent/40" : ""} ${props.invalid ? "border-destructive" : ""}`}
        onDragOver={(event) => {
          if (props.disabled || busy) return;
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          if (!props.disabled && !busy) void take([...event.dataTransfer.files]);
        }}
      >
        <input
          ref={input}
          id={props.id}
          name={props.name}
          type="file"
          className="sr-only"
          accept={accept}
          multiple={many}
          disabled={props.disabled || busy || full}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            // The same file can be chosen again after it was taken out.
            event.target.value = "";
            void take(files);
          }}
        />
        <ui.Button type="button" variant="outline" size="sm" disabled={props.disabled || busy || full} onClick={() => input.current?.click()}>
          {busy ? t("ftg.file.uploading") : t(!many && values.length > 0 ? "ftg.file.replace" : many ? "ftg.file.chooseMany" : image ? "ftg.file.chooseImage" : "ftg.file.choose")}
        </ui.Button>
        <span className="text-muted-foreground">{t("ftg.file.drop")}</span>
        {maxSize !== undefined ? <span className="text-xs text-muted-foreground">{t("ftg.file.limit", { max: formatSize(maxSize) })}</span> : null}
      </div>
      {values.length > 0 ? (
        <ul className="flex flex-col gap-1" data-ftg-files={values.length}>
          {values.map((value, index) => (
            <li key={index} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm" data-ftg-file={nameOf(value)}>
              {image ? <Thumb value={value} /> : null}
              <span className="min-w-0 flex-1 truncate" title={nameOf(value)}>
                {nameOf(value)}
              </span>
              {isFile(value) ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatSize(value.size)}</span> : null}
              <button type="button" className={`${partButton} size-7 shrink-0 text-muted-foreground hover:bg-muted`} disabled={props.disabled || busy} aria-label={t("ftg.file.remove", { name: nameOf(value) })} onClick={() => remove(index)}>
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive" data-ftg-file-problem>
          {problem}
        </p>
      ) : null}
    </div>
  );
}
