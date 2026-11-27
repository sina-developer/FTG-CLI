import { useEffect, useState } from "react";
import { normalizeDigits } from "../../core/normalize";
import type { WidgetProps } from "../types";
import { durationKind, fromMinutes, splitDuration, toMinutes } from "./duration";

const digits = (text: string) => normalizeDigits(text).replace(/\D/g, "");

export function Widget(props: WidgetProps) {
  const { ui, t, view, field } = props;
  const kind = durationKind(field.type, view.options?.unit);
  const [parts, setParts] = useState(() => splitDuration(props.value, kind));

  /** What the two boxes add up to, as the field keeps it. Both empty is no duration at all. */
  const valueOf = (next: { hours: string; minutes: string }) => (next.hours === "" && next.minutes === "" ? null : fromMinutes(Number(next.hours || 0) * 60 + Number(next.minutes || 0), kind));

  // Follow outside changes (prefill, reset) without rewriting what is being typed (90 minutes stays "90").
  useEffect(() => {
    const mine = toMinutes(valueOf(parts), kind);
    const theirs = toMinutes(props.value, kind);
    if ((mine === null) !== (theirs === null) || (mine !== null && theirs !== null && Math.round(mine) !== Math.round(theirs))) setParts(splitDuration(props.value, kind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value, kind]);

  const change = (next: { hours: string; minutes: string }) => {
    setParts(next);
    props.onChange(valueOf(next));
  };

  return (
    <div className="flex items-center gap-2" data-ftg-widget="duration" data-ftg-unit={kind}>
      <ui.Input
        id={props.id}
        name={props.name}
        type="text"
        inputMode="numeric"
        dir="ltr"
        className="w-20"
        value={parts.hours}
        placeholder="0"
        aria-label={t("ftg.duration.hours")}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        disabled={props.disabled}
        onChange={(event) => change({ ...parts, hours: digits(event.target.value) })}
        onBlur={props.onBlur}
      />
      <span className="text-sm text-muted-foreground">{t("ftg.duration.h")}</span>
      <ui.Input
        id={`${props.id}--minutes`}
        type="text"
        inputMode="numeric"
        dir="ltr"
        className="w-20"
        value={parts.minutes}
        placeholder="0"
        aria-label={t("ftg.duration.minutes")}
        aria-invalid={props.invalid || undefined}
        disabled={props.disabled}
        onChange={(event) => change({ ...parts, minutes: digits(event.target.value) })}
        onBlur={props.onBlur}
      />
      <span className="text-sm text-muted-foreground">{t("ftg.duration.min")}</span>
    </div>
  );
}
