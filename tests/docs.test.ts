import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./helpers";

const read = (file: string) => readFileSync(path.join(repoRoot, file), "utf8");

/** Every text file of the package: what git tracks, or, outside a checkout, what is on disk. */
function packageFiles(): string[] {
  try {
    return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repoRoot, encoding: "utf8" })
      .split("\n")
      .filter((file) => /\.(md|ts|tsx|json|yaml|mjs|css)$/.test(file) && file !== "package-lock.json" && existsSync(path.join(repoRoot, file)));
  } catch {
    return ["README.md", "CHANGELOG.md", ...readdirSync(path.join(repoRoot, "docs")).map((file) => `docs/${file}`)];
  }
}

describe("the repository stands on its own", () => {
  it("has the documents it is built from, and ships them with the package", () => {
    for (const file of ["openapi-backend-rules.md", "Front-Structure.md", "forms-tables-system.md", "ftg-guard-integration.md"]) {
      expect(existsSync(path.join(repoRoot, "docs", file)), `docs/${file}`).toBe(true);
    }
    expect(JSON.parse(read("package.json")).files).toContain("docs");
  });

  it("does not send a reader to another repository", () => {
    // This file names the pattern it looks for, so it is the one exception.
    for (const file of packageFiles().filter((entry) => entry !== "tests/docs.test.ts")) {
      const text = read(file);
      expect(/front-end-boilerplate|boilerplate-docs/i.test(text), `${file} mentions the old docs repository`).toBe(false);
    }
  });

  it("has no link in its documents that leads nowhere", () => {
    const documents = ["README.md", "CHANGELOG.md", ...readdirSync(path.join(repoRoot, "docs")).map((file) => `docs/${file}`), ...readdirSync(path.join(repoRoot, "skill", "reference")).map((file) => `skill/reference/${file}`), "skill/SKILL.md"];
    for (const file of documents) {
      for (const match of read(file).matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)(?:#[^)]*)?\)/g)) {
        const target = path.join(repoRoot, path.dirname(file), decodeURIComponent(match[1] as string));
        expect(existsSync(target), `${file} links to ${match[1]}`).toBe(true);
      }
    }
  });

  it("cites sections of the backend rules that exist", () => {
    const rules = read("docs/openapi-backend-rules.md");
    const sections = new Set([...rules.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1])));
    expect(sections.size).toBeGreaterThan(10);
    const cited: number[] = [];
    for (const file of packageFiles().filter((entry) => entry.startsWith("src/cli/"))) {
      const text = read(file);
      // Every message that names the rules names them where they are: in this package.
      for (const mention of text.matchAll(/openapi-backend-rules\.md/g)) {
        expect(text.slice(Math.max(0, (mention.index ?? 0) - 5), (mention.index ?? 0) + 43), file).toBe("docs/openapi-backend-rules.md in the ftg package");
      }
      for (const match of text.matchAll(/openapi-backend-rules\.md in the ftg package[,( ]+sections? ([0-9, toand]+)/g)) {
        const numbers = (match[1] as string).match(/\d+/g)?.map(Number) ?? [];
        // "2 to 4" means every section in between.
        if (/\d+ to \d+/.test(match[1] as string)) for (let section = numbers[0] as number; section <= (numbers[1] as number); section += 1) cited.push(section);
        cited.push(...numbers);
      }
    }
    expect(cited.length).toBeGreaterThan(5);
    for (const section of cited) expect(sections.has(section), `section ${section} of the backend rules`).toBe(true);
  });
});
