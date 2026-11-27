import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtinTransforms, FTG_VERSION, shadcnComponentFor, widgetMetas, type FieldDef } from "../src/core";
import { pickWidget } from "../src/cli/openapi/ir";
import { builtinWidgets } from "../src/widgets/components";
import manifest from "../src/widgets/manifest.json";
import { repoRoot } from "./helpers";

const field = (def: Partial<FieldDef>): FieldDef => ({ type: "string", required: false, ...def });

describe("widget registry", () => {
  it("has a component for every meta and a meta for every component", () => {
    expect(Object.keys(builtinWidgets).sort()).toEqual(widgetMetas.map((meta) => meta.name).sort());
    expect(new Set(widgetMetas.map((meta) => meta.name)).size).toBe(widgetMetas.length);
  });

  // The backward-compatibility gate. Projects reference widgets by name in their schemas, so a
  // released name must keep working forever. Removing or renaming one fails here; the fix is to
  // put the widget back and add the new behavior under a new name.
  it("never drops or renames a released widget", () => {
    const current = Object.fromEntries(widgetMetas.map((meta) => [meta.name, meta.since]));
    for (const [name, since] of Object.entries(manifest)) {
      expect(current[name], `widget "${name}" (released in ${since}) is missing`).toBe(since);
    }
    expect(Object.keys(current).sort(), "add new widgets to src/widgets/manifest.json").toEqual(Object.keys(manifest).sort());
  });

  it("keeps the built-in transforms that released schemas reference", () => {
    expect(Object.keys(builtinTransforms)).toEqual(expect.arrayContaining(["copy", "nestedId", "nestedIds", "emptyToNull", "moneyUnits", "scale", "items", "normalizeDigits", "normalizeText", "datetimeUtc"]));
  });

  it("uses only UI contract primitives, with sketches that fit a preview cell", () => {
    for (const meta of widgetMetas) {
      for (const primitive of meta.ui) expect(shadcnComponentFor[primitive], `${meta.name} uses ${primitive}`).toBeTruthy();
      expect(Array.from(meta.sketch).length, `${meta.name} sketch`).toBeLessThanOrEqual(24);
      expect(meta.description.length).toBeGreaterThan(0);
    }
  });

  it("picks the documented default widget for each kind of field", () => {
    const pick = (def: Partial<FieldDef>, name = "value") => pickWidget(field(def), name).name;
    expect(pick({})).toBe("text");
    expect(pick({ format: "email" })).toBe("email");
    expect(pick({ format: "password" })).toBe("password");
    expect(pick({}, "phone")).toBe("phone");
    expect(pick({ maxLength: 2000 })).toBe("textarea");
    expect(pick({ type: "integer" })).toBe("number");
    expect(pick({ type: "integer", money: { unit: "minor", exponent: 2 } })).toBe("money");
    expect(pick({ type: "boolean" })).toBe("switch");
    expect(pick({ type: "date" })).toBe("date");
    expect(pick({ type: "datetime" })).toBe("datetime");
    expect(pick({ type: "enum", values: ["a", "b"] })).toBe("radio");
    expect(pick({ type: "enum", values: ["a", "b", "c", "d", "e", "f"] })).toBe("select");
    expect(pick({ relation: { readField: "country", idKey: "id" } }, "countryId")).toBe("select");
    expect(pick({ type: "integer" }, "version")).toBe("hidden");
    expect(pick({ readOnly: true })).toBe("hidden");
  });

  it("keeps the version constant in sync with package.json", () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { version: string };
    expect(FTG_VERSION).toBe(pkg.version);
  });
});
