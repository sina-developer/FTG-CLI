import { normalizeDigits } from "../../core/normalize";

// The Persian (Jalali) calendar by arithmetic, after the algorithm of Borkowski as used by
// jalaali-js: years of the 2820-year cycle between the "breaks" below follow a 33-year pattern
// of leap years. Good for the Jalali years 1 to 3177.

export type JalaliDate = { jy: number; jm: number; jd: number };

const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
export const JALALI_MIN_YEAR = 1;
export const JALALI_MAX_YEAR = 3177;

const div = (a: number, b: number) => Math.trunc(a / b);
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b;

/** For a Jalali year: years since the last leap year (0 = this one is leap), its Gregorian year, and the March day of its first day. */
function yearInfo(jy: number): { leap: number; gy: number; march: number } {
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0] as number;
  let jump = 0;
  for (let index = 1; index < BREAKS.length; index += 1) {
    const jm = BREAKS[index] as number;
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

/** Julian day number of a Gregorian date. */
function gregorianToDay(gy: number, gm: number, gd: number): number {
  const day = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  return day - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
}

function dayToGregorian(day: number): { gy: number; gm: number; gd: number } {
  let j = 4 * day + 139361631;
  j = j + div(div(4 * day + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

export function isLeapJalaliYear(jy: number): boolean {
  return yearInfo(jy).leap === 0;
}

/** Days in a Jalali month: 31 in the first six, 30 in the next five, 29 or 30 in the last. */
export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaliYear(jy) ? 30 : 29;
}

export function isValidJalali(jy: number, jm: number, jd: number): boolean {
  return [jy, jm, jd].every(Number.isInteger) && jy >= JALALI_MIN_YEAR && jy <= JALALI_MAX_YEAR && jm >= 1 && jm <= 12 && jd >= 1 && jd <= jalaliMonthLength(jy, jm);
}

export function toGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  const info = yearInfo(jy);
  return dayToGregorian(gregorianToDay(info.gy, 3, info.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1);
}

export function toJalali(gy: number, gm: number, gd: number): JalaliDate {
  const day = gregorianToDay(gy, gm, gd);
  let jy = gy - 621;
  const info = yearInfo(jy);
  let k = day - gregorianToDay(gy, 3, info.march);
  if (k >= 0) {
    // The first six months have 31 days each.
    if (k <= 185) return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    k -= 186;
  } else {
    // Before the new year: the date is in the last months of the year before.
    jy -= 1;
    k += 179;
    if (info.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** A Gregorian YYYY-MM-DD as a Jalali date, or null when it is not a real day. */
export function isoToJalali(iso: unknown): JalaliDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof iso === "string" ? iso : "");
  if (!match) return null;
  const [gy, gm, gd] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(gy, gm - 1, gd));
  if (date.getUTCFullYear() !== gy || date.getUTCMonth() !== gm - 1 || date.getUTCDate() !== gd) return null;
  const jalali = toJalali(gy, gm, gd);
  return jalali.jy >= JALALI_MIN_YEAR && jalali.jy <= JALALI_MAX_YEAR ? jalali : null;
}

export function jalaliToIso(date: JalaliDate): string {
  const { gy, gm, gd } = toGregorian(date.jy, date.jm, date.jd);
  return `${pad(gy, 4)}-${pad(gm)}-${pad(gd)}`;
}

/** A Jalali date as it is typed: 1405/01/31. */
export function formatJalali(date: JalaliDate): string {
  return `${pad(date.jy, 4)}/${pad(date.jm)}/${pad(date.jd)}`;
}

/** What a person typed (1405/1/31, 1405-01-31, in Latin or Persian digits) as a Jalali date, or null when it is not a real day. */
export function parseJalali(text: string): JalaliDate | null {
  const match = /^(\d{3,4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(normalizeDigits(text).trim());
  if (!match) return null;
  const date = { jy: Number(match[1]), jm: Number(match[2]), jd: Number(match[3]) };
  return isValidJalali(date.jy, date.jm, date.jd) ? date : null;
}

/** The weekday of a Jalali date, counted from Saturday (0), the first day of the Persian week. */
export function jalaliWeekday(date: JalaliDate): number {
  const { gy, gm, gd } = toGregorian(date.jy, date.jm, date.jd);
  return (new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay() + 1) % 7;
}
