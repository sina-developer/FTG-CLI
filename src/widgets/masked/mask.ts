import { normalizeDigits } from "../../core/normalize";

type Slot = { kind: "digit" | "letter" | "any" } | { literal: string };
export type Mask = {
  slots: Slot[];
  /** Fixed text the mask starts with ("+98 "), before the first character that is typed. */
  prefix: string;
  /** How many characters are typed. */
  size: number;
};

const isLiteral = (slot: Slot): slot is { literal: string } => "literal" in slot;
const fits = (slot: Slot, char: string) => !isLiteral(slot) && (slot.kind === "digit" ? /\d/ : slot.kind === "letter" ? /\p{L}/u : /[\p{L}\d]/u).test(char);
const compact = (text: string) => text.replace(/\s+/g, "");

/** `#` a digit, `A` a letter, `*` either; `\` before one of these makes it fixed text. Everything else is fixed text. */
export function parseMask(pattern: string): Mask {
  const slots: Slot[] = [];
  const chars = Array.from(pattern);
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index] as string;
    if (char === "\\" && index + 1 < chars.length) slots.push({ literal: chars[(index += 1)] as string });
    else if (char === "#") slots.push({ kind: "digit" });
    else if (char === "A") slots.push({ kind: "letter" });
    else if (char === "*") slots.push({ kind: "any" });
    else slots.push({ literal: char });
  }
  const first = slots.findIndex((slot) => !isLiteral(slot));
  const prefix = (first === -1 ? slots : slots.slice(0, first)).map((slot) => (isLiteral(slot) ? slot.literal : "")).join("");
  return { slots, prefix, size: slots.filter((slot) => !isLiteral(slot)).length };
}

/** The typed characters laid into the pattern. Stops after the last one: no fixed text is left hanging at the end. */
export function formatMask(mask: Mask, raw: string): string {
  const chars = Array.from(raw);
  if (chars.length === 0) return "";
  let out = "";
  let used = 0;
  for (const slot of mask.slots) {
    if (used >= chars.length) break;
    if (isLiteral(slot)) out += slot.literal;
    else out += chars[(used += 1) - 1];
  }
  return out;
}

/** Characters fitted to the typed places of the pattern one after another: for a value kept without the pattern. */
export function fitRaw(mask: Mask, text: string): string {
  const inputs = mask.slots.filter((slot) => !isLiteral(slot));
  let raw = "";
  for (const char of Array.from(normalizeDigits(text))) {
    const slot = inputs[Array.from(raw).length];
    if (!slot) break;
    if (fits(slot, char)) raw += char;
  }
  return raw;
}

/**
 * The typed characters of a text that is laid out in the pattern (what the box shows, edited, or a
 * value kept with the pattern). Fixed text is stepped over where it is found; a character that
 * does not belong in its place is dropped.
 */
export function unmask(mask: Mask, input: string): string {
  let text = normalizeDigits(input);
  let slots = mask.slots;
  if (mask.prefix !== "") {
    const fixed = compact(mask.prefix);
    // The fixed start is there (as shown, or pasted without its spaces): step over all of it at once.
    if (fixed !== "" && compact(text).startsWith(fixed)) {
      let seen = 0;
      let cut = 0;
      const chars = Array.from(text);
      while (cut < chars.length && seen < Array.from(fixed).length) {
        if (!/\s/.test(chars[cut] as string)) seen += 1;
        cut += 1;
      }
      text = chars.slice(cut).join("");
    }
    slots = slots.slice(Array.from(mask.prefix).length);
  }
  const chars = Array.from(text);
  let raw = "";
  let at = 0;
  for (const slot of slots) {
    if (at >= chars.length) break;
    if (isLiteral(slot)) {
      if (chars[at] === slot.literal) at += 1;
      continue;
    }
    while (at < chars.length && !fits(slot, chars[at] as string)) at += 1;
    if (at >= chars.length) break;
    raw += chars[at];
    at += 1;
  }
  return raw;
}

/** Where the caret belongs in the laid-out text after `count` typed characters. */
export function caretAfter(mask: Mask, formatted: string, count: number): number {
  if (count <= 0) return Math.min(Array.from(mask.prefix).length, formatted.length);
  let seen = 0;
  let position = 0;
  for (const slot of mask.slots) {
    if (position >= formatted.length) break;
    position += 1;
    if (!isLiteral(slot) && (seen += 1) === count) break;
  }
  return position;
}

/** The pattern with a line for every character still to type: what an empty box shows. */
export function maskHint(mask: Mask): string {
  return mask.slots.map((slot) => (isLiteral(slot) ? slot.literal : "_")).join("");
}
