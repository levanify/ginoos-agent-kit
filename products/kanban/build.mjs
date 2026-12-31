import { build } from "esbuild";
import { copyFile, readFile } from "node:fs/promises";

const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
await build({
  entryPoints: ["web/app.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/web/app.js",
});
for (const file of ["index.html", "style.css", "panel.html"])
  await copyFile("web/" + file, "dist/web/" + file);
// @agent-access/client and @agent-kit/database are not published, so the files that run their code have it inside.
await build({
  entryPoints: [
    "src/server.ts",
    "src/http.ts",
    "src/index.ts",
    "src/schema.ts",
  ],
  bundle: true,
  format: "esm",
  platform: "node",
  external: [
    "./demo.js",
    "./engine.js",
    "./http.js",
    "./index.js",
    "./model.js",
    "./schema.js",
    "./tools.js",
    "./visit.js",
    ...Object.keys(dependencies),
  ],
  outdir: "dist",
});
