import type { ReactNode } from "react";
import type { FieldDef } from "../core/types";
import type { FtgInputProps, FtgUiContract } from "../core/ui-contract";
import type { WidgetProps } from "./types";

/** Shared body of the single-line input widgets. Each widget passes only what differs. */
export function InputWidget({
  props,
  ...input
}: { props: WidgetProps } & Pick<FtgInputProps, "type" | "inputMode" | "autoComplete" | "dir">) {
  const { ui, view, t } = props;
  return (
    <ui.Input
      {...input}
      id={props.id}
      name={props.name}
      value={typeof props.value === "string" || typeof props.value === "number" ? props.value : ""}
      placeholder={view.placeholder ? t(view.placeholder) : undefined}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.onChange(event.target.value)}
      onBlur={props.onBlur}
    />
  );
}

/** Options are strings; a field of numbers (integer IDs) gets its numbers back. */
export function fromOption(field: FieldDef | undefined, value: string): string | number {
  return (field?.type === "integer" || field?.type === "number") && value !== "" ? Number(value) : value;
}

export const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** One chosen value of a list, with a button that takes it out. Drawn with the kit's badge when the project has one. */
export function Chip({ ui, children, onRemove, removeLabel, disabled }: { ui: FtgUiContract; children: ReactNode; onRemove?: () => void; removeLabel?: string; disabled?: boolean }) {
  const body = (
    <>
      <span>{children}</span>
      {onRemove ? (
        <button
          type="button"
          className="rounded-sm opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
          aria-label={removeLabel}
          disabled={disabled}
          onClick={onRemove}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
    </>
  );
  const Badge = ui.Badge;
  if (Badge) {
    return (
      <Badge variant="secondary" className="gap-1">
        {body}
      </Badge>
    );
  }
  return <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">{body}</span>;
}

/** A checkbox: the kit's when the project has one (tables bring it), a native one otherwise. */
export function Check({ ui, id, checked, onChange, disabled, label }: { ui: FtgUiContract; id?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label?: string }) {
  const Checkbox = ui.Checkbox;
  if (Checkbox) return <Checkbox id={id} checked={checked} disabled={disabled} aria-label={label} onCheckedChange={(next) => onChange(next === true)} />;
  return <input id={id} type="checkbox" className="size-4 accent-primary" checked={checked} disabled={disabled} aria-label={label} onChange={(event) => onChange(event.target.checked)} />;
}

/** The small button of a control made of several parts (a step up, a row taken out). */
export const partButton =
  "inline-flex items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";
