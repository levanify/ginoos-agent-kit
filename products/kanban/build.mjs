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
// @agent-access/client is not published, so the files that run its code have it inside.
await build({
  entryPoints: ["src/server.ts", "src/http.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  external: [
    "./demo.js",
    "./http.js",
    "./index.js",
    "./tools.js",
    "./visit.js",
    ...Object.keys(dependencies),
  ],
  outdir: "dist",
});
