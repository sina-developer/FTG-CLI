import { useEffect, useMemo, useRef, useState } from "react";
import type { WidgetProps } from "../types";
import { formatJalali, isoToJalali, JALALI_MAX_YEAR, JALALI_MIN_YEAR, jalaliMonthLength, jalaliToIso, jalaliWeekday, parseJalali, toJalali, type JalaliDate } from "./jalali";

const FALLBACK_MONTHS = ["Farvardin", "Ordibehesht", "Khordad", "Tir", "Mordad", "Shahrivar", "Mehr", "Aban", "Azar", "Dey", "Bahman", "Esfand"];
/** 7 January 2023 was a Saturday: the first day of the Persian week. */
const A_SATURDAY = Date.UTC(2023, 0, 7);
const DAY = 86_400_000;

const dayButton = "inline-flex size-8 items-center justify-center rounded-md text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring";
const navButton = "inline-flex size-7 items-center justify-center rounded-md text-base outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

function today(): JalaliDate {
  const now = new Date();
  return toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** What the box shows for a field value: the Jalali date of a real day, or the text as it is. */
const display = (value: unknown) => {
  const date = isoToJalali(value);
  return date ? formatJalali(date) : typeof value === "string" ? value : "";
};
/** What the field gets for a typed text: the Gregorian day, nothing, or the text itself so validation flags it. */
const report = (text: string) => {
  if (text.trim() === "") return "";
  const date = parseJalali(text);
  return date ? jalaliToIso(date) : text;
};

export function Widget(props: WidgetProps) {
  const { ui, t, view, locale } = props;
  const [text, setText] = useState(() => display(props.value));
  const [open, setOpen] = useState(false);
  const selected = isoToJalali(props.value);
  const [shown, setShown] = useState<{ jy: number; jm: number }>(() => selected ?? today());
  const root = useRef<HTMLDivElement>(null);

  // Follow outside changes (prefill, reset) without fighting what is being typed.
  useEffect(() => {
    if (report(text) !== (props.value ?? "")) setText(display(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  // The calendar closes on a click anywhere else and on Escape.
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const names = useMemo(() => {
    const number = new Intl.NumberFormat(locale, { useGrouping: false });
    let months = FALLBACK_MONTHS;
    let weekdays = ["Sa", "Su", "Mo", "Tu", "We", "Th", "Fr"];
    try {
      const month = new Intl.DateTimeFormat(`${locale}-u-ca-persian`, { month: "long", timeZone: "UTC" });
      // The 15th of each month of one Jalali year, as the days they are in the Gregorian calendar.
      months = FALLBACK_MONTHS.map((_name, index) => {
        const { gy, gm, gd } = isoParts(jalaliToIso({ jy: 1400, jm: index + 1, jd: 15 }));
        return month.format(new Date(Date.UTC(gy, gm - 1, gd)));
      });
      const weekday = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
      weekdays = weekdays.map((_name, index) => weekday.format(new Date(A_SATURDAY + index * DAY)));
    } catch {
      // A runtime without the Persian calendar: the transliterated names.
    }
    return { months, weekdays, number: (value: number) => number.format(value) };
  }, [locale]);

  const pick = (date: JalaliDate | null) => {
    setText(date ? formatJalali(date) : "");
    props.onChange(date ? jalaliToIso(date) : "");
    props.onBlur();
    setOpen(false);
  };
  const move = (months: number) => {
    const index = shown.jy * 12 + (shown.jm - 1) + months;
    const next = { jy: Math.floor(index / 12), jm: (index % 12) + 1 };
    if (next.jy >= JALALI_MIN_YEAR && next.jy <= JALALI_MAX_YEAR) setShown(next);
  };
  const toggle = () => {
    // Opens on the month of the chosen day, or of today.
    if (!open) setShown(selected ?? today());
    setOpen(!open);
  };

  const now = today();
  const offset = jalaliWeekday({ ...shown, jd: 1 });
  const days = Array.from({ length: jalaliMonthLength(shown.jy, shown.jm) }, (_day, index) => index + 1);
  const title = `${names.months[shown.jm - 1]} ${names.number(shown.jy)}`;
  const same = (date: JalaliDate | null, day: number) => date !== null && date.jy === shown.jy && date.jm === shown.jm && date.jd === day;

  return (
    <div ref={root} className="relative" data-ftg-widget="jalali-date">
      <div className="flex items-center gap-2">
        <ui.Input
          id={props.id}
          name={props.name}
          type="text"
          inputMode="numeric"
          dir="ltr"
          autoComplete="off"
          value={text}
          placeholder={view.placeholder ? t(view.placeholder) : t("ftg.jalali.placeholder")}
          disabled={props.disabled}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            props.onChange(report(next));
          }}
          onBlur={() => {
            // A real day is rewritten the standard way: 1405/1/5 becomes 1405/01/05.
            const date = parseJalali(text);
            if (date) setText(formatJalali(date));
            props.onBlur();
          }}
        />
        <ui.Button type="button" variant="outline" size="icon" disabled={props.disabled} aria-label={t("ftg.jalali.open")} onClick={toggle}>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <rect x="2" y="3" width="12" height="11" rx="1.5" />
            <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
          </svg>
        </ui.Button>
      </div>
      {open ? (
        <div className="absolute start-0 top-full z-50 mt-1 w-72 rounded-md border bg-popover p-3 text-popover-foreground shadow-md" data-ftg-calendar>
          <div className="flex items-center justify-between gap-1 pb-2">
            <div className="flex gap-0.5">
              <button type="button" className={navButton} aria-label={t("ftg.jalali.prevYear")} disabled={shown.jy <= JALALI_MIN_YEAR} onClick={() => move(-12)}>
                <span aria-hidden="true" className="rtl:rotate-180">
                  «
                </span>
              </button>
              <button type="button" className={navButton} aria-label={t("ftg.jalali.prevMonth")} onClick={() => move(-1)}>
                <span aria-hidden="true" className="rtl:rotate-180">
                  ‹
                </span>
              </button>
            </div>
            <span className="text-sm font-medium" aria-live="polite" data-ftg-calendar-title>
              {title}
            </span>
            <div className="flex gap-0.5">
              <button type="button" className={navButton} aria-label={t("ftg.jalali.nextMonth")} onClick={() => move(1)}>
                <span aria-hidden="true" className="rtl:rotate-180">
                  ›
                </span>
              </button>
              <button type="button" className={navButton} aria-label={t("ftg.jalali.nextYear")} disabled={shown.jy >= JALALI_MAX_YEAR} onClick={() => move(12)}>
                <span aria-hidden="true" className="rtl:rotate-180">
                  »
                </span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {names.weekdays.map((name, index) => (
              <span key={index} aria-hidden="true" className="py-1 text-xs text-muted-foreground">
                {name}
              </span>
            ))}
            {Array.from({ length: offset }, (_blank, index) => (
              <span key={`blank-${index}`} />
            ))}
            {days.map((day) => {
              const chosen = same(selected, day);
              return (
                <button
                  key={day}
                  type="button"
                  className={`${dayButton} ${chosen ? "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground" : same(now, day) ? "border" : ""}`}
                  aria-label={`${names.number(day)} ${title}`}
                  aria-pressed={chosen}
                  data-ftg-day={day}
                  onClick={() => pick({ ...shown, jd: day })}
                >
                  {names.number(day)}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-2">
            <ui.Button type="button" variant="ghost" size="sm" onClick={() => pick(now)}>
              {t("ftg.jalali.today")}
            </ui.Button>
            <ui.Button type="button" variant="ghost" size="sm" onClick={() => pick(null)}>
              {t("ftg.jalali.clear")}
            </ui.Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function isoParts(iso: string): { gy: number; gm: number; gd: number } {
  const [gy, gm, gd] = iso.split("-").map(Number);
  return { gy: gy as number, gm: gm as number, gd: gd as number };
}
