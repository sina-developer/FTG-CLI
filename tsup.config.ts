import { readFile, writeFile } from "node:fs/promises";
import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/core/index.ts", form: "src/form/index.ts", table: "src/table/index.ts", testing: "src/testing/index.ts", gallery: "src/gallery/index.ts", "base-ui": "src/base-ui/index.tsx" },
    format: ["esm"],
    dts: true,
    clean: true,
    target: "es2022",
    external: ["react", "react-dom", "react-hook-form", "react/jsx-runtime", "@tanstack/react-table", "@tanstack/react-query", "nuqs"],
    esbuildOptions(options) {
      options.jsx = "automatic";
    },
    // The form, table, gallery and base-ui entries are client modules; the core entry stays importable from Server Components.
    async onSuccess() {
      for (const file of ["dist/form.js", "dist/table.js", "dist/gallery.js", "dist/base-ui.js"]) {
        const code = await readFile(file, "utf8");
        if (!code.startsWith('"use client"')) await writeFile(file, `"use client";\n${code}`);
      }
    },
  },
  {
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    target: "node20",
    platform: "node",
    banner: { js: "#!/usr/bin/env node" },
  },
]);
