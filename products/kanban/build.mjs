import { build } from "esbuild";
import { copyFile, readdir, readFile } from "node:fs/promises";

const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
await build({
  entryPoints: ["web/app.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/web/app.js",
});
for (const file of ["index.html", "style.css", "panel.html"])
  await copyFile("web/" + file, "dist/web/" + file);
// The shared packages are not published, so their code is inside. All in one build, so that each class is there once.
const sources = await readdir("src");
await build({
  entryPoints: sources.map((name) => "src/" + name),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  external: Object.keys(dependencies),
  outdir: "dist",
});
