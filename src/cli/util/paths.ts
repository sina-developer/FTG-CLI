import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Cleans a path that was typed, pasted or dragged into a terminal.
 * Handles what PowerShell, cmd and POSIX shells produce:
 *   & 'C:\My Specs\api.json'      PowerShell drag with spaces
 *   "C:\My Specs\api.json"        cmd drag with spaces
 *   C:\My` Specs\api.json         PowerShell backtick escapes
 *   /home/me/My\ Specs/api.json   POSIX backslash escapes
 *   '/home/me/My Specs/api.json'  POSIX quoted drag
 *   file:///home/me/api.json      file URLs
 *   ~/specs/api.json              home shorthand
 */
export function normalizeTypedPath(input: string, platform: NodeJS.Platform = process.platform): string {
  let value = input.trim();
  // PowerShell prefixes a dragged path containing spaces with the call operator.
  if (value.startsWith("& ")) value = value.slice(2).trim();

  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) {
    value = value.slice(1, -1);
    // Inside single quotes a POSIX shell writes a literal quote as '\'' and PowerShell as ''.
    if (quote === "'") value = value.replace(/'\\''/g, "'").replace(/''/g, "'");
  } else {
    const windowsLike = /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\");
    if (windowsLike || platform === "win32") {
      // PowerShell escapes with a backtick; backslashes are separators here.
      value = value.replace(/`(.)/g, "$1");
    } else {
      // POSIX: a backslash escapes the next character.
      value = value.replace(/\\(.)/g, "$1");
    }
  }

  if (/^file:\/\//i.test(value)) {
    try {
      value = fileURLToPath(value);
    } catch {
      // Leave it as typed; the caller reports that the file was not found.
    }
  }
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) {
    value = path.join(os.homedir(), value.slice(1));
  }
  return value;
}

export function isUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** Forward-slash path relative to `from`, for config files, provenance and messages. */
export function relativePosix(from: string, to: string): string {
  const relative = path.relative(from, to).split(path.sep).join("/");
  return relative === "" ? "." : relative;
}

export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .toLowerCase();
}

export function camel(name: string): string {
  const parts = kebab(name).split("-").filter(Boolean);
  return parts.map((part, index) => (index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1))).join("");
}

export function pascal(name: string): string {
  const value = camel(name);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** `firstName` → "First name"; `countryId` → "Country". */
export function humanize(name: string): string {
  const words = kebab(name.replace(/Id$/, "")).split("-").filter(Boolean);
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
