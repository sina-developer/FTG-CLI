const PERSIAN_ZERO = 0x06f0;
const ARABIC_ZERO = 0x0660;

/** Persian and Arabic digits → ASCII digits; locale decimal/group separators → "." and none. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= PERSIAN_ZERO && code <= PERSIAN_ZERO + 9) out += String(code - PERSIAN_ZERO);
    else if (code >= ARABIC_ZERO && code <= ARABIC_ZERO + 9) out += String(code - ARABIC_ZERO);
    else if (ch === "٫") out += ".";
    else if (ch === "٬") out += "";
    else out += ch;
  }
  return out;
}

/** Arabic yeh and kaf → Persian yeh and kaf. */
export function normalizeChars(input: string): string {
  return input.replace(/ي/g, "ی").replace(/ك/g, "ک");
}

/** Parses user-typed numbers in any supported script. Returns null for empty or invalid input. */
export function parseNumber(input: string): number | null {
  const cleaned = normalizeDigits(input).replace(/[\s,]/g, "");
  if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
